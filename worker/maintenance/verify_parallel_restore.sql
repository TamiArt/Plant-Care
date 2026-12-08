-- Read-only validation for a freshly populated PlantCare D1 database.
-- Run only after migrations, Better Auth schema creation and data import.
-- This file contains SELECT/PRAGMA checks only; it does not modify rows.

SELECT 'app_users' AS table_name, COUNT(*) AS row_count FROM app_users
UNION ALL SELECT 'plants', COUNT(*) FROM plants
UNION ALL SELECT 'plant_photos', COUNT(*) FROM plant_photos
UNION ALL SELECT 'user', COUNT(*) FROM "user"
UNION ALL SELECT 'account', COUNT(*) FROM account
UNION ALL SELECT 'session', COUNT(*) FROM session
UNION ALL SELECT 'verification', COUNT(*) FROM verification;

-- Rows whose app user is missing.
SELECT COUNT(*) AS plants_without_app_user
FROM plants p
LEFT JOIN app_users u ON u.id = p.user_id
WHERE u.id IS NULL;

-- Photo rows whose plant/user owner does not match.
SELECT COUNT(*) AS photos_with_invalid_owner
FROM plant_photos ph
LEFT JOIN plants p
  ON p.id = ph.plant_id
 AND p.user_id = ph.user_id
WHERE p.id IS NULL;

-- Invalid or missing gallery JSON.
SELECT COUNT(*) AS plants_with_invalid_photo_ids_json
FROM plants
WHERE photo_ids IS NULL OR json_valid(photo_ids) = 0;

-- Active gallery references without a matching active photo Blob owned by the same plant/user.
SELECT COUNT(*) AS active_photo_references_without_valid_blob
FROM plants p
JOIN json_each(CASE WHEN json_valid(p.photo_ids) THEN p.photo_ids ELSE '[]' END) ref ON 1 = 1
LEFT JOIN plant_photos ph
  ON ph.id = ref.value
 AND ph.plant_id = p.id
 AND ph.user_id = p.user_id
 AND ph.deleted_at IS NULL
WHERE p.deleted_at IS NULL
  AND ph.id IS NULL;

-- Photo binaries whose stored byte_size does not match the actual Blob.
SELECT COUNT(*) AS photos_with_invalid_blob_size
FROM plant_photos
WHERE photo_blob IS NULL
   OR byte_size IS NULL
   OR length(photo_blob) <> byte_size;

-- Count tombstones separately; they are retained history, not active photos.
SELECT
  COUNT(*) AS tombstoned_photo_rows,
  COALESCE(SUM(byte_size), 0) AS tombstoned_photo_bytes
FROM plant_photos
WHERE deleted_at IS NOT NULL;

-- SQLite/D1 foreign-key integrity. Expected result: zero rows.
PRAGMA foreign_key_check;
