# PlantCare — Stage 0: read-only diagnostics and backup runbook

Production origin: `https://plant-care-khaki.vercel.app`  
D1: `plantcare-db` (`55937f6a-40ff-4cc9-b9d5-1ae53031e289`)  
Worker build marker in source: `phone-sync-migration-guard-v5` (not proof of deployed runtime).

**Safety:** no migrations, SQL writes, site-data clearing, reinstall, photo re-linking, or forced sync during this stage. Never share cookies, tokens, passwords, plant names, notes, emails, raw Blob data, or a SQL backup in GitHub/chat.

## Source-level checks completed

- `worker/wrangler.toml` maps Worker binding `DB` to the D1 name/ID above. This is configuration, not live runtime evidence.
- `GET /api/health` runs `SELECT 1` and reads schema metadata via `sqlite_schema`, `pragma_table_info`, and `d1_migrations`; it does not read plant rows or Blob contents.
- Authenticated `GET /api/sync/photo-diagnostics` first checks schema readiness. If schema is incomplete it returns 503 before per-user gallery queries. If ready, it reads only the signed-in user's plant/photo metadata and checks references and `length(photo_blob)` vs `byte_size`; it does not compute Blob hashes.
- Local DB is IndexedDB `plantcare`, version 1, stores `plants`, `photos`, `meta`; photos index `by-plant`. Local garden persistence is separate from cloud sync.

## 1. Live Worker health — GET only

Open `https://plant-care-khaki.vercel.app/api/health` in the production browser profile. Record HTTP status, `workerBuild`, `database`, `schemaReady`, missing tables/columns/triggers, unsafe triggers, migration ledger availability, applied/pending migrations, ledger conflicts, safety warnings and timestamp. Do not infer the deployed Worker version from source or Vercel deployment metadata.

## 2. D1 inventory — read-only SQL

Run in Cloudflare D1 Console only after confirming the database ID.

```sql
SELECT type, name, tbl_name, sql
FROM sqlite_schema
WHERE type IN ('table', 'index', 'trigger')
ORDER BY type, tbl_name, name;

PRAGMA table_info('app_users');
PRAGMA table_info('plants');
PRAGMA table_info('plant_photos');
PRAGMA table_info('sync_state');
PRAGMA table_info('user');
PRAGMA table_info('session');
PRAGMA table_info('account');
PRAGMA table_info('verification');

SELECT id, name FROM d1_migrations ORDER BY id;
```

If the ledger/table query fails, record the exact error; do not create or edit the ledger.

The project pins Wrangler `4.120.0`, whose D1 migration file ordering is numeric by leading prefix with a lexicographic filename tiebreaker for equal prefixes. Therefore the two `0004` files have deterministic order: `0004_care_preferences.sql` then `0004_photo_deletion_tombstones.sql`. The duplicate prefix is informational; it does not by itself block migrations. The pending `0002_photo_blob.sql` and the schema/ledger mismatch are the actual hard blockers.

Only if the relevant columns exist, run:

```sql
SELECT
  COUNT(*) AS plant_rows,
  SUM(CASE WHEN deleted_at IS NULL THEN 1 ELSE 0 END) AS active_plant_rows,
  SUM(CASE WHEN deleted_at IS NOT NULL THEN 1 ELSE 0 END) AS deleted_plant_rows
FROM plants;

SELECT
  COUNT(*) AS photo_rows,
  COALESCE(SUM(byte_size), 0) AS declared_blob_bytes,
  COALESCE(SUM(length(photo_blob)), 0) AS actual_blob_bytes,
  SUM(CASE WHEN photo_blob IS NULL OR length(photo_blob) = 0 THEN 1 ELSE 0 END) AS empty_or_missing_blob_rows,
  SUM(CASE WHEN byte_size IS NULL OR byte_size <> length(photo_blob) THEN 1 ELSE 0 END) AS blob_size_mismatch_rows,
  SUM(CASE WHEN deleted_at IS NOT NULL THEN 1 ELSE 0 END) AS deleted_photo_rows
FROM plant_photos;
```

These are aggregate counts only. Do not export user rows as diagnostic output.

## 3. Phone IndexedDB read-back — read-only

Run in the browser context of the **phone's production origin**, not desktop and not a preview URL. The script refuses to create/upgrade a database; it uses readonly transactions and emits aggregate counts only.

```js
(async () => {
  if (typeof indexedDB.databases !== "function") {
    throw new Error("Safe database enumeration unavailable; stopped without opening or creating a database.");
  }
  const known = (await indexedDB.databases()).find(x => x.name === "plantcare");
  if (!known || typeof known.version !== "number") {
    throw new Error("Existing plantcare DB not found; no database was created.");
  }
  const db = await new Promise((resolve, reject) => {
    const r = indexedDB.open("plantcare", known.version);
    r.onupgradeneeded = () => { r.transaction?.abort(); reject(new Error("Unexpected upgrade; stopped.")); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(new Error("DB blocked by another tab."));
  });
  try {
    const required = ["plants", "photos", "meta"];
    const stores = Array.from(db.objectStoreNames);
    const missingStores = required.filter(x => !stores.includes(x));
    if (missingStores.length) return { ok: false, missingStores, stores, version: db.version };

    const tx = db.transaction(required, "readonly");
    const read = store => new Promise((resolve, reject) => {
      const r = tx.objectStore(store).getAll();
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const [plants, photos, meta] = await Promise.all([read("plants"), read("photos"), read("meta")]);
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error("Readonly transaction aborted"));
    });

    const photoById = new Map(photos.map(p => [p.id, p]));
    const active = plants.filter(p => p.deletedAt == null);
    const deleted = plants.filter(p => p.deletedAt != null);
    const refs = new Set();
    let missingRefs = 0, wrongOwners = 0;
    for (const plant of active) {
      const tombstones = new Set(Array.isArray(plant.deletedPhotoIds) ? plant.deletedPhotoIds : []);
      const ids = new Set([
        ...(typeof plant.photoId === "string" ? [plant.photoId] : []),
        ...(Array.isArray(plant.photoIds) ? plant.photoIds.filter(x => typeof x === "string") : [])
      ]);
      for (const id of ids) {
        if (tombstones.has(id)) continue;
        refs.add(id);
        const photo = photoById.get(id);
        if (!photo) missingRefs++;
        else if (photo.plantId !== plant.id) wrongOwners++;
      }
    }
    let validBlobs = 0, emptyBlobs = 0, blobBytes = 0;
    for (const photo of photos) {
      if (photo.blob instanceof Blob && photo.blob.size > 0) {
        validBlobs++;
        blobBytes += photo.blob.size;
      } else emptyBlobs++;
    }
    const report = {
      ok: true, readOnly: true, database: db.name, version: db.version, stores,
      plantRecords: plants.length, activePlantRecords: active.length, deletedPlantRecords: deleted.length,
      photoRecords: photos.length, photoRecordsWithNonEmptyBlob: validBlobs,
      photoRecordsWithMissingOrEmptyBlob: emptyBlobs, totalLocalBlobBytes: blobBytes,
      missingActivePhotoReferences: missingRefs, wrongPlantPhotoReferences: wrongOwners,
      unreferencedPhotoRecords: photos.filter(p => !refs.has(p.id)).length,
      metaRecords: meta.length, legacyStoragePresent: localStorage.getItem("plantcare_v1") !== null
    };
    console.log("PlantCare local read-only integrity report:", report);
    return report;
  } finally { db.close(); }
})();
```

Interpretation: non-empty Blob count proves Blob objects can be read locally, not that cloud copies exist. Missing references or wrong owners require investigation; unreferenced photos are a review signal, not permission to delete. Also record whether the app visibly reports a storage error and whether the expected plants/photos remain visible. This script cannot inspect in-memory `storageError`.

## 4. Auth — GET only

Run in the same phone browser profile:

```js
(async () => {
  const r = await fetch("/api/auth/get-session", {
    method: "GET", credentials: "include", cache: "no-store",
    headers: { Accept: "application/json" }
  });
  const b = await r.json().catch(() => null);
  const report = {
    httpStatus: r.status, responseOk: r.ok,
    contentType: r.headers.get("content-type"),
    responseIsJson: b !== null,
    userPresent: Boolean(b && typeof b === "object" && b.user),
    sessionPresent: Boolean(b && typeof b === "object" && b.session)
  };
  console.log("PlantCare auth read-only report:", report);
  return report;
})();
```

Never copy/send cookie values, Authorization headers, session tokens, email addresses, or raw response JSON.

## 5. D1 backup and restore rehearsal — requires Cloudflare access

This connection currently has no Cloudflare D1 access. When using a Cloudflare-authenticated terminal, first verify the database ID. Export to a private local folder:

```bash
mkdir -p ./private-backups
npx wrangler d1 export plantcare-db --remote --output ./private-backups/plantcare-db-stage0.sql
test -s ./private-backups/plantcare-db-stage0.sql
wc -c ./private-backups/plantcare-db-stage0.sql
sha256sum ./private-backups/plantcare-db-stage0.sql
```

A non-empty export is **not** a verified backup. Create a separate disposable D1 database, import the export there (never production), then compare schema objects, migration ledger, aggregate plant/photo counts and Blob byte totals. Record the disposable DB ID, import exit code, comparison result and SHA-256. Keep the SQL file private; do not attach it to GitHub, PRs or chat. If restore rehearsal is not completed, mark backup as exported but unverified.

## 6. Stage 0 status

| Evidence | Status |
|---|---|
| Source configuration and diagnostics paths | Checked |
| Live Worker build marker and health response | Not verified from this environment |
| Live D1 schema and migration ledger | Not verified; no Cloudflare connection |
| Live D1 photo/Blob aggregate integrity | Not verified |
| Phone IndexedDB read-back | Not verified; no access to phone browser profile |
| Phone-profile auth response | Not verified |
| D1 export | Not created |
| Restore rehearsal in disposable D1 | Not performed |

**Stage 0 remains blocked until live D1 evidence, phone read-back, auth status and a successfully restored backup are recorded.** No migrations, production writes or deploys are authorized by this runbook.
