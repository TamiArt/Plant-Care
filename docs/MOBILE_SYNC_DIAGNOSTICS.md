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

**Critical migration safety warning:** `0001_initial.sql` already creates `plant_photos`; `0002_photo_blob.sql` then executes `DROP TABLE IF EXISTS plant_photos` before recreating it. Running `wrangler d1 migrations apply` while `0002` is pending can therefore delete the existing cloud photo rows and binary data.

If diagnostics show `plant_photos.photo_blob` and the legacy `cleanup_replaced_plant_photo` trigger while the D1 ledger lists only `0001_initial.sql`, the schema contains the signature of `0002` but the migration ledger does not record it. Treat this as schema/ledger drift (for example, SQL may have been applied outside Wrangler), not as permission to replay the migration. The Worker now flags this conflict and marks migration execution blocked.

Do not run `wrangler d1 migrations apply`, do not execute `0002_photo_blob.sql` manually, and do not edit `d1_migrations` to mark a migration applied until the actual table structure, cloud photo row count, binary storage, and a verified backup have been reconciled. Local IndexedDB photos and cloud D1 photo blobs are separate stores.

## Safe next investigation

1. Read `/api/health` and the in-app copied report.
2. Compare the reported D1 migration ledger with the actual schema. The ledger may be unavailable or may not reflect changes applied manually; the schema inspection remains authoritative for required columns and triggers.
3. Run only the read-only Wrangler listing command against the configured remote database:
   `npx wrangler d1 migrations list plantcare-db --remote --config worker/wrangler.toml`
4. Review the exact unapplied migration files and their order, including both `0004` files, and compare them with the live schema. The two `0004` filenames must not be renamed after deployment.
5. Keep migration execution blocked while `0002` is pending in the ledger. First reconcile the schema/ledger conflict and verify a cloud-photo backup. Only then design a separately reviewed, non-destructive recovery plan; do not use the generic Wrangler apply command as a shortcut.
6. Re-check `/api/health` after any approved schema change.

Cloudflare documents that D1 records applied migration filenames in `d1_migrations` and provides `wrangler d1 migrations list` to list unapplied files. See the official [D1 migrations documentation](https://developers.cloudflare.com/d1/reference/migrations/) and [Wrangler D1 commands](https://developers.cloudflare.com/workers/wrangler/commands/d1/).

## Expected recovery evidence

- Worker build marker is `phone-sync-diagnostics-v3`.
- `schemaReady` is `true`.
- `missingTables`, `missingColumns`, `missingTriggers`, and `unsafeTriggers` are empty.
- The migration ledger and Wrangler's read-only listing have been reconciled.
- The health response reports `migrationExecutionBlocked: false` before any migration command is considered.
- No migration that drops/recreates `plant_photos` is replayed over existing cloud photo data.
- Local IndexedDB counts remain stable before and after the cloud schema repair.
- Only after those checks pass, run photo gallery diagnostics and then normal cross-device sync.
