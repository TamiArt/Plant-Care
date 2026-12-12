> **Устаревший исторический план.** Этот документ описывает прежнюю схему с одной базой `plantcare-db` и предложением создать `plantcare-db-v2`. Он не соответствует текущему production-разделению `AUTH_DB = plantcare-db` и `DB = plantcare-garden-data`. Не используйте его команды для production без сверки. Актуальные подтверждённые сведения, этапы и безопасный порядок восстановления находятся в [PRODUCTION_GARDEN_D1_RECOVERY_RUNBOOK.md](./PRODUCTION_GARDEN_D1_RECOVERY_RUNBOOK.md). В частности, не запускайте миграции по старым инструкциям этого файла.

# Parallel D1 recovery and controlled cutover

## Decision

A clean second D1 database is a reasonable recovery path when the production database has persistent schema/ledger drift. It avoids running the destructive `0002_photo_blob.sql` against the only copy of the data.

This is a **parallel migration**, not a reset:
- Keep the current database `plantcare-db` (ID currently configured in `worker/wrangler.toml`) unchanged.
- Create a separate empty D1 database for the repaired schema.
- Build the new schema from the repository migrations, then copy data into it.
- Validate the new database before changing the Worker binding.
- Keep the old database and its export as a read-only archive after cutover.

Creating a new database does not itself fix application bugs. It only removes accumulated schema drift if the new database is initialized and populated correctly.

## Important distinction: two different backups

### 1. Full Cloudflare D1 export — required

This preserves the cloud database contents, including:
- all plant rows (including soft-deleted rows);
- all cloud photo rows and their binary `photo_blob` values;
- app user mapping;
- Better Auth user and password-account records.

Create a full export before any production change:

```bash
npx wrangler d1 export plantcare-db --remote --output=./private-backups/plantcare-old-full.sql --config=worker/wrangler.toml
```

Keep this file outside Git and in encrypted storage. It contains personal garden data, photos, and authentication-related records. Do not upload it to a public issue or commit it.

Cloudflare documents that a running D1 export temporarily blocks database requests. Schedule the export during a quiet maintenance window. See [D1 import/export documentation](https://developers.cloudflare.com/d1/best-practices/import-export-data/).

### 2. PlantCare JSON backup — supplemental, not a D1 replacement

The app's JSON backup contains plant records, local photo Blobs, settings, global notes, and watering snapshots. Backup v4 (added in this branch) exports every IndexedDB photo row, including unreferenced Blobs. It is valuable as a second source for phone-local changes and photos.

It does **not** contain:
- Better Auth users/password hashes/sessions;
- the complete D1 migration ledger;
- every cloud-only photo row or any unreferenced cloud photo;
- a complete server database snapshot.

Older v3 files only include Blobs referenced by active plants; they may omit local photo rows that are not currently referenced. The diagnostic snapshot reported 41 local Blobs but 33 active references, so an existing v3 file must not be assumed to contain all 41. Keep the phone IndexedDB untouched and, after this branch is deployed, create a fresh v4 export on the phone. Never use the phone JSON as the only source when rebuilding D1. Do not choose “Заменить всё” as a way to restore the cloud database: that UI action replaces local IndexedDB data, not D1. When importing a v3 backup, the updated restore logic preserves local photo rows not present in that older file.

## Current repository facts

- Current production D1 binding is `DB` in `worker/wrangler.toml`, database name `plantcare-db`.
- App tables are `app_users`, `plants`, and `plant_photos`.
- Better Auth tables required by schema health are `user`, `session`, `account`, and `verification`.
- Photo binaries are stored in `plant_photos.photo_blob` in D1, not in R2.
- The current migration chain is `0001_initial.sql`, `0002_photo_blob.sql`, `0003_photo_gallery.sql`, `0004_care_preferences.sql`, `0004_photo_deletion_tombstones.sql`, `0005_preserve_deleted_photo_tombstones.sql`, `0006_photo_deletion_timestamp.sql`.
- `0002_photo_blob.sql` contains `DROP TABLE IF EXISTS plant_photos`. It is unsafe to run against the current database, but it is safe as part of the normal migration chain on a newly created empty database.
- `worker/authMigration.ts` contains the Better Auth migration helper. It is not currently exposed as a one-time migration command/route in `worker/index.ts`; the new database must have its Better Auth tables created and verified before the Worker is switched to it.

## Proposed transfer

### Phase A — freeze and preserve the old source

1. Keep the existing schema guard in place. Do not run normal sync against the old database while it reports `schemaReady: false`.
2. Save the full D1 SQL export above and the phone's JSON backup as separate files. After backup v4 is deployed, create a fresh v4 file from the phone; do not overwrite or delete the existing file.
3. Record the export timestamp, file sizes, and SHA-256 hashes. Keep at least two encrypted copies.
4. Do not run `wrangler d1 migrations apply`, `0002_photo_blob.sql`, or any manual repair SQL against the old database.

The full export is the rollback/archive artifact. The old D1 itself remains intact and is not deleted or repurposed.

### Phase B — create and initialize the new database

After the backup is verified:

```bash
npx wrangler d1 create plantcare-db-v2
```

Record the new database ID. Do not replace the old ID in `worker/wrangler.toml` yet.

Apply the repository migration chain to the **new database only**:

```bash
npx wrangler d1 migrations apply plantcare-db-v2 --remote --config=worker/wrangler.toml
```

The target must be the new database name. Stop if Wrangler reports an unexpected pending migration, schema error, or target mismatch.

Then initialize Better Auth's tables on the new database using the repository's Better Auth migration helper (a dedicated one-time, protected invocation still needs to be wired before this stage). Do not point the production Worker at the new database until `user`, `session`, `account`, and `verification` all exist.

### Phase C — copy cloud data, not the old schema

The target schema must come from the repository migrations, not from the old SQL schema dump.

Export data-only from the old D1 for the application and account tables. Exclude `d1_migrations`: the new database must keep the ledger created by its own migrations.

Example source export (data only):

```bash
npx wrangler d1 export plantcare-db --remote --no-schema \
  --table=app_users --table=plants --table=plant_photos \
  --table=user --table=account \
  --output=./private-backups/plantcare-transfer-data.sql \
  --config=worker/wrangler.toml
```

This intentionally does not copy `session` or `verification`; users will sign in again after cutover. Keep the same Better Auth secret when deploying the new Worker, and preserve the `user` and `account` rows (including password account hashes) so existing email/password accounts remain available. If there are additional auth providers or app tables in the live database, inspect and explicitly include them before import.

Import the data-only file into the new database only after a staging import has demonstrated that the generated SQL is compatible with the target schema and foreign-key order:

```bash
npx wrangler d1 execute plantcare-db-v2 --remote \
  --file=./private-backups/plantcare-transfer-data.sql \
  --config=worker/wrangler.toml
```

The data-only export must be reviewed before execution. It must contain inserts for the intended tables only and must not contain `CREATE TABLE`, trigger replacement, or `d1_migrations` writes.

### Phase D — reconcile the phone backup

The old cloud schema does not have all gallery/tombstone columns. When its rows are inserted into the new schema, newly introduced fields receive their defaults. In particular, old rows may have only the legacy `photo_id` field and an empty `photo_ids` array.

After cloud data import, backfill only the legacy primary-photo reference where the new gallery field is empty:

```sql
UPDATE plants
SET photo_ids = CASE
  WHEN photo_id IS NULL THEN '[]'
  ELSE json_array(photo_id)
END
WHERE photo_ids IS NULL OR photo_ids = '[]';
```

This preserves old cloud primary-photo references; it cannot reconstruct a multi-photo gallery that never reached D1.

Use a fresh v4 phone JSON backup as a second source (the old v3 file is not a complete Blob archive). Also complete the separate cloud-photo BLOB transfer described above:
- compare plant IDs and timestamps against the imported cloud rows;
- compare every photo ID, plant ID, byte length, and Blob;
- add only missing/verified local photo records;
- preserve existing cloud rows when the same ID has conflicting metadata or bytes;
- merge `deletedPhotoIds` as deletion tombstones, never by blindly clearing a tombstone;
- preserve global notes/settings from the local backup.

Do not assume the app's current local import button writes directly to D1: it restores the local IndexedDB snapshot. Cloud restoration must be an explicit, separately verified operation. Never bulk overwrite a newer cloud row with an older phone snapshot.

### Phase E — validate before cutover

Run `worker/maintenance/verify_parallel_restore.sql` against the new database. Save its output and compare it with:
- counts from the old D1 export;
- the phone backup's plant/photo counts and byte totals;
- the expected account ID and email;
- the list of missing/extra photo IDs.

At minimum require:
- all expected app/auth tables exist;
- expected account and app-user IDs match;
- all source plant rows are accounted for;
- photo row counts and Blob byte lengths match the transfer inventory;
- no invalid `photo_ids` JSON;
- no active plant reference points to a missing/deleted/wrong-owner photo;
- `PRAGMA foreign_key_check` returns no rows;
- schema health reports `schemaReady: true`, no missing/unsafe triggers, and the new migration ledger is complete.

Do not cut over if any count or checksum differs without a documented explanation.

### Phase F — controlled cutover

1. Stop writes/sync briefly and record the final old-database export/inventory.
2. Update only the D1 `database_id` in `worker/wrangler.toml` to the new ID; keep the old database name/ID in the recovery notes.
3. Deploy the Worker and verify `/health` reports the new build and `schemaReady: true`.
4. Sign in again and verify the same account, plants, notes, watering history, gallery and photo downloads.
5. Resume normal sync only after the read-only checks pass.

The Vercel frontend API URL does not need to change if the Worker URL stays the same; the Worker binding changes which D1 database it uses.

## Rollback rules

- Before any writes reach the new database, rollback is simple: redeploy the previous Worker configuration pointing to the untouched old D1.
- After new writes have been accepted, simply switching the Worker back to the old D1 would lose those post-cutover writes. First export the new database and reconcile the delta; do not discard or overwrite either copy.
- Keep the old database unchanged and available for read-only comparison for an agreed retention period. Do not delete it after cutover.
- The old D1 is an archive, not a live secondary replica. There is no automatic dual-write or automatic merge between the two databases.

## Not performed by this branch

This branch adds the recovery plan, read-only validation SQL, and backup v4 support. It does not create a Cloudflare database, export/import production data, alter the Worker binding, deploy the Worker, run migrations, or read/modify the current phone IndexedDB/Blob data. Backup v4 can only be generated after this branch is merged and the frontend is deployed.

## Official Cloudflare references

- [D1 import/export](https://developers.cloudflare.com/d1/best-practices/import-export-data/)
- [D1 Wrangler commands](https://developers.cloudflare.com/d1/wrangler-commands/)
- [D1 Time Travel and backups](https://developers.cloudflare.com/d1/reference/time-travel/)
