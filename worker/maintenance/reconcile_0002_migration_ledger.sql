-- Guarded reconciliation of the D1 migration ledger.
--
-- PURPOSE:
-- 0002_photo_blob.sql is known to have left its table/trigger artifacts in D1,
-- but its name is absent from d1_migrations. This statement records 0002 as
-- applied ONLY when the full expected table-column, index and trigger
-- fingerprint is present.
--
-- SAFETY:
-- - Does not read, update, delete, copy or recreate plant/photo rows.
-- - Does not execute the destructive contents of 0002_photo_blob.sql.
-- - If any fingerprint check fails, this inserts zero rows.
-- - Take and verify a D1 export before executing this maintenance statement.
-- - Inspect the returned changes count. It must be exactly 1, or 0 only if the
--   migration is already recorded. Any other result requires investigation.
--
-- Do not run wrangler d1 migrations apply until this guarded reconciliation
-- has been reviewed against the live schema and the backup is verified.

INSERT INTO d1_migrations (name)
SELECT '0002_photo_blob.sql'
WHERE
  NOT EXISTS (
    SELECT 1 FROM d1_migrations WHERE name = '0002_photo_blob.sql'
  )
  AND EXISTS (
    SELECT 1 FROM sqlite_schema
    WHERE type = 'table' AND name = 'plant_photos'
  )
  AND (
    SELECT COUNT(*)
    FROM pragma_table_info('plant_photos')
    WHERE name IN (
      'id', 'user_id', 'plant_id', 'photo_blob', 'mime_type',
      'width', 'height', 'byte_size', 'created_at', 'updated_at'
    )
  ) = 10
  -- 0002 creates an exact ten-column table. Reject hybrid schemas that still
  -- contain the legacy storage_key/deleted_at columns from 0001.
  AND (
    SELECT COUNT(*) FROM pragma_table_info('plant_photos')
  ) = 10
  AND NOT EXISTS (
    SELECT 1 FROM pragma_table_info('plant_photos')
    WHERE name IN ('storage_key', 'deleted_at')
  )
  AND EXISTS (
    SELECT 1 FROM pragma_table_info('plant_photos')
    WHERE name = 'photo_blob' AND upper(type) = 'BLOB' AND "notnull" = 1
  )
  AND EXISTS (
    SELECT 1 FROM pragma_table_info('plant_photos')
    WHERE name = 'byte_size' AND upper(type) = 'INTEGER' AND "notnull" = 1
  )
  AND EXISTS (
    SELECT 1 FROM sqlite_schema
    WHERE type = 'index' AND name = 'idx_plant_photos_user_id'
  )
  AND EXISTS (
    SELECT 1 FROM sqlite_schema
    WHERE type = 'index' AND name = 'idx_plant_photos_plant_id'
  )
  AND EXISTS (
    SELECT 1 FROM sqlite_schema
    WHERE type = 'trigger'
      AND name = 'cleanup_replaced_plant_photo'
      AND lower(sql) LIKE '%after update of photo_id, deleted_at%'
      AND lower(sql) LIKE '%old.photo_id%'
      AND lower(sql) LIKE '%new.photo_id%'
      AND lower(sql) LIKE '%delete from plant_photos%'
  );
