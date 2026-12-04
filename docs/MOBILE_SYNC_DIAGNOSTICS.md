# Mobile sync and photo diagnostics

## What the mobile report checks

The **Check photo links** action runs two independent read-only checks:

1. **This device — IndexedDB**
   - number of stored photo Blob records;
   - number of photo IDs referenced by active plants;
   - references without a local Blob;
   - empty/invalid Blob records;
   - total local Blob size.

2. **Cloud gallery — D1**
   - deployed Worker build marker and database connectivity;
   - required tables and columns;
   - photo deletion trigger definitions;
   - D1 `d1_migrations` history, when available;
   - applied, pending and likely relevant migration filenames.

The checks do not upload, delete, replace or rebind any photo. A failed cloud schema check does not mean the local IndexedDB Blob records are missing.

The **Copy technical report** action copies counts, schema metadata and error details only. It does not include plant names, email, credentials, photo IDs, or Blob contents.

## Existing migrations implicated by the current schema checks

| Schema element | Existing migration |
| --- | --- |
| `plants.photo_ids` | `0003_photo_gallery.sql` |
| `plants.misting_enabled`, `plants.supplemental_light` | `0004_care_preferences.sql` |
| `plants.deleted_photo_ids` | `0004_photo_deletion_tombstones.sql` |
| `mark_removed_plant_photos` trigger | `0005_preserve_deleted_photo_tombstones.sql` |
| `plant_photos.deleted_at` | `0006_photo_deletion_timestamp.sql` |

There are two different migration files with the numeric prefix `0004`. The diagnostic reports this as a migration-ordering warning; it does not rename files or assume that the duplicate prefix alone caused the failure.

**Destructive migration warning:** `0002_photo_blob.sql` contains `DROP TABLE IF EXISTS plant_photos`. Never replay this migration against a production database without a separately reviewed data-preservation plan and verified backup. Local IndexedDB photos and cloud D1 photo blobs are separate stores.

## Safe next investigation

1. Read `/api/health` and the in-app copied report.
2. Compare the reported D1 migration ledger with the actual schema. The ledger may be unavailable or may not reflect changes applied manually; the schema inspection remains authoritative for required columns and triggers.
3. Run only the read-only Wrangler listing command against the configured remote database:
   `npx wrangler d1 migrations list plantcare-db --remote --config worker/wrangler.toml`
4. Review the exact unapplied migration files and their order, including both `0004` files. Do not run `wrangler d1 migrations apply` until the destructive `0002` history and a backup are confirmed.
5. Only after the migration plan is reviewed, apply the minimum required safe migrations to the existing `plantcare-db`, then re-check `/api/health`.

Cloudflare documents that D1 records applied migration filenames in `d1_migrations` and provides `wrangler d1 migrations list` to list unapplied files. See the official [D1 migrations documentation](https://developers.cloudflare.com/d1/reference/migrations/) and [Wrangler D1 commands](https://developers.cloudflare.com/workers/wrangler/commands/d1/).

## Expected recovery evidence

- Worker build marker is `phone-sync-diagnostics-v3`.
- `schemaReady` is `true`.
- `missingTables`, `missingColumns`, `missingTriggers`, and `unsafeTriggers` are empty.
- The migration ledger and Wrangler's read-only listing have been reconciled.
- Local IndexedDB counts remain stable before and after the cloud schema repair.
- Only after those checks pass, run photo gallery diagnostics and then normal cross-device sync.
