# Production D1 ledger reconciliation

## Why the database is blocked

The reported production state is not a duplicate-prefix problem. The `0004` `0004` duplicate is only a warning. The hard conflict is that the live `plant_photos` table has the `photo_blob` column and the old `cleanup_replaced_plant_photo` trigger, while `d1_migrations` records only `0001_initial.sql`. That is the artifact fingerprint of `0002_photo_blob.sql` without its ledger entry.

Running `wrangler d1 migrations apply` before reconciling this mismatch is unsafe: Wrangler would treat 0002 as pending and execute its `DROP TABLE IF EXISTS plant_photos` statement.

## What this branch changes

- The authenticated photo diagnostics endpoint now reads only columns that exist, using legacy `photo_id` when `photo_ids` is absent and safe SQL fallbacks for absent tombstone columns. It can return cloud photo counts/issues and schema state with HTTP 200 while write/sync routes remain blocked.
- `worker/maintenance/reconcile_0002_migration_ledger.sql` is a guarded, metadata-only ledger statement. It records 0002 only if the expected photo table columns, indexes and old trigger fingerprint all exist. It does not execute 0002 and does not touch photo rows.
- Mobile export reads independent Blobs concurrently and downloads compact JSON rather than pretty-printed JSON to reduce CPU work and file size.

## Production recovery sequence — NOT executed by this PR

1. Export the production D1 database and verify that the export can be read. Preserve the current phone IndexedDB and do not clear browser data.
2. Inspect `sqlite_schema`, `pragma_table_info('plant_photos')`, the two expected indexes, the full SQL definition of `cleanup_replaced_plant_photo`, and `d1_migrations`.
3. If and only if the guarded fingerprint matches exactly, execute `reconcile_0002_migration_ledger.sql` as a separate maintenance statement. Confirm exactly one ledger row was inserted (or that 0002 was already recorded). If it inserts zero unexpectedly, stop.
4. Re-run read-only schema/photo diagnostics. Confirm 0002 is no longer pending and the actual schema still matches the preflight snapshot.
5. Only after a verified backup and this reconciliation, review the pending forward migrations 0003–0006 in Wrangler's resolved order. They add gallery/tombstone/care fields and replace the physical-delete trigger with the tombstone trigger. Apply them only after explicit production approval.
6. Verify the final schema, trigger definitions, ledger and cloud photo diagnostics before unblocking sync.

## Safety boundary

This branch does not connect to or modify production D1, does not run Wrangler migrations, does not deploy the Worker, does not insert a ledger row, and does not upload/delete/rebind cloud photos. The local SQL file is a guarded repair artifact, not an instruction to run it without the backup and preflight above.
