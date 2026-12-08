# Production D1 ledger reconciliation

## Why the database is blocked

The reported production state is not a duplicate-prefix problem. The `0004` `0004` duplicate is only a warning. The hard conflict is that the live `plant_photos` table has the `photo_blob` column and the old `cleanup_replaced_plant_photo` trigger, while `d1_migrations` records only `0001_initial.sql`. That is the artifact fingerprint of `0002_photo_blob.sql` without its ledger entry.

Running `wrangler d1 migrations apply` before reconciling this mismatch is unsafe: Wrangler would treat 0002 as pending and execute its `DROP TABLE IF EXISTS plant_photos` statement.

## Interpreting the current photo diagnostics

When the response reports `cloudPhotoRows.referenceCoverageLimited: true`, D1 does not have `plants.photo_ids`. The diagnostics query deliberately falls back to the legacy `plants.photo_id` field. Therefore `checkedReferences` counts only references visible through that legacy field; it is not a complete count of gallery references. Additional gallery items cannot be classified until `0003_photo_gallery.sql` has been safely applied.

A `missing_photo_row` issue means that an active plant reference has no matching row in D1. It does not mean that the local IndexedDB Blob is missing. Compare the photo ID with the local phone inventory before deciding whether the binary can be restored.

After the schema is fully ready and the Worker health check reports `schemaReady: true`, the normal phone sync can restore referenced local binaries: `syncGarden` first persists and confirms plant/gallery metadata, then `syncPhotos` uploads local Blobs whose IDs still belong to active plants. This path does not intentionally delete local photos or reassign photo IDs. Do not attempt this while the schema guard is active.

## Проверка присланного диагностического разбора

Важные уточнения по фактическому коду репозитория:

- `mark_removed_plant_photos` и `cleanup_replaced_plant_photo` — SQL-триггеры, а не хранимые процедуры или функции.
- Фото не хранятся в R2: текущий Worker записывает бинарный Blob непосредственно в колонку `plant_photos.photo_blob` в D1. PUT выполняет один INSERT/UPSERT, который записывает бинарные данные и метаданные одной строкой.
- Ссылка в `plants.photo_ids` намеренно сохраняется до PUT: endpoint проверяет, что ID уже входит в галерею растения, прежде чем принять Blob. Поэтому это двухэтапный процесс: сначала синхронизируются метаданные растения/галереи, затем загружается Blob. При сбое PUT ссылка может временно остаться без строки фото; локальный Blob не удаляется, а следующая обычная синхронизация повторяет загрузку.
- Полной атомарной транзакции между обновлением растения и загрузкой Blob нет, но Blob и строка `plant_photos` записываются одним D1 INSERT/UPSERT. Компенсирующий rollback всего metadata sync здесь не предусмотрен и не должен имитироваться удалением локальных данных.
- Схема уже проверяется не при старте процесса Worker, а на каждом health-запросе и перед каждым запросом синхронизации/фото. Это безопаснее для edge Worker: процесс не имеет постоянного старта, а guard блокирует операции записи при несовместимой схеме.
- Отдельный `/sync/force` или `/plants/resync` в текущем Worker не обнаружен. Полный повторный обмен выполняется существующим клиентским `syncGarden` через штатную команду синхронизации; пока schema guard возвращает 503, его запуск не восстановит данные.
- Отдельный `/debug/orphan-photos` не нужен: уже существует аутентифицированный read-only `GET /api/sync/photo-diagnostics`. Он проверяет активные ссылки и может принимать конкретные пары `plantId:photoId` через `ref` query-параметры.

### Почему нельзя применять предложенный вручную ALTER TABLE

Предложенный набор ALTER-команд не совпадает с авторитетными миграциями проекта. Например, `0004_care_preferences.sql` задаёт `misting_enabled INTEGER NOT NULL DEFAULT 1`, а `supplemental_light` имеет тип TEXT. Триггер создаётся миграцией 0005, а не SQL-процедурой. Использовать ручной SQL вместо миграций нельзя: это может привести к другой схеме и ложному состоянию migration ledger.

### Как будет разобрана разница 33 vs 27

Проверка теперь передаёт до 50 локальных пар `plantId:photoId` на существующий диагностический endpoint. Отчёт отдельно покажет:
- сколько ссылок найдено в серверных полях растений;
- сколько локальных ссылок с телефона сверено с D1;
- для каждой локальной ссылки — `missing_plant`, `missing_plant_reference`, `missing_photo_row`, `deleted_photo_row`, `wrong_plant` и другие статусы.

Так можно отличить отсутствующее растение от отсутствующей ссылки или отсутствующей строки фото, вместо попытки объяснить разницу счётчиков предположениями.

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
