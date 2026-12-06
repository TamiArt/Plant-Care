# PlantCare: audit of local persistence, cloud sync and D1 schema

Audit baseline: current `main` commit `c6c23e700c02e84b433b89e91b381c91d26e98af` (PR #49 merged) plus current branch source inspected on 2026-12-06. This is a source-code audit; no production D1 rows, Cloudflare account settings, Vercel runtime, or device IndexedDB were read or changed.

## Executive conclusion

The immediate reason the phone does not save to the shared cloud database is confirmed in the client code: `syncPlantsWithCloud()` and `getPlantsFromCloud()` call `probeWorkerRuntime()` before making any plant GET/POST request. The probe requires an allowed Worker build and `schemaReady === true`. The phone's report shows missing required columns/triggers, so the probe throws and the POST to `/api/sync/plants` is never sent. Photo upload is downstream of plant metadata sync and is therefore also stopped. This is an intentional fail-closed safety gate, not evidence that the phone's IndexedDB writes are failing.

Local plant changes are written separately to IndexedDB by `gardenRepository.ts`; `useGardenPlantActions.ts` awaits those transactions before updating React state. Therefore local persistence must be diagnosed independently using `storageError`, IndexedDB read-back, and the local diagnostics. The supplied report says local photo Blobs were not modified by schema inspection.

## Confirmed findings

### P0 — cloud sync is deliberately blocked before any plant write

- `src/features/garden/sync/syncRepository.ts`: both push and pull await `probeWorkerRuntime()`.
- The probe marks the Worker healthy only when HTTP is OK, `ok === true`, D1 is reachable, build marker equals `phone-sync-migration-guard-v4`, and `schemaReady === true`.
- The phone report explicitly lists missing `plants.photo_ids`, `plants.deleted_photo_ids`, `plants.misting_enabled`, `plants.supplemental_light`, `plant_photos.deleted_at`, missing `mark_removed_plant_photos`, and unsafe `cleanup_replaced_plant_photo`.
- Consequently `syncPlantsWithCloud()` throws before `fetch('/api/sync/plants', {method:'POST'})`. `syncGarden()` never reaches either metadata pass or `syncPhotos()`.
- `refreshFromCloud()` is blocked by the same probe. This prevents a stale desktop snapshot from overwriting the phone, but also prevents cloud reads.

### P0 — destructive migration and D1 ledger divergence

- `0001_initial.sql` creates `plant_photos` with `storage_key` and `deleted_at`.
- `0002_photo_blob.sql` executes `DROP TABLE IF EXISTS plant_photos`, then recreates the table with `photo_blob` and no `deleted_at`. This can destroy pre-existing cloud photo rows.
- The phone reports `photo_blob` and `cleanup_replaced_plant_photo` exist while the ledger records only `0001_initial.sql`. That is strong evidence of schema/ledger divergence and is consistent with 0002 having been executed outside the migration ledger. It is not proof of how/when it was executed.
- Never run the full pending migration chain or 0002 manually on production. First obtain a verified D1 export/backup and read-only inventory of table definitions, row counts, blob lengths and migration ledger.
- The two `0004_*.sql` files have duplicate numeric prefixes. Wrangler ordering must be verified against the exact deployed Wrangler version and migration list; do not rename historical migration files casually.

### P1 — photo metadata can be committed while binary upload later fails

- `syncGarden.ts` first POSTs plant metadata, then does a second metadata pass to confirm photo membership, and only then uploads binaries.
- If binary upload fails, metadata writes already committed; there is no distributed transaction/rollback across plant metadata and photo Blob uploads. The app correctly reports failure and retains local data, but D1 may temporarily contain references with missing Blob rows.
- This makes the photo diagnostics essential after any interrupted upload. It also means a successful plant POST alone is not proof that the full photo gallery was synchronized.

### P1 — server's plant UPSERT can silently reject ordinary fields

- `worker/syncPlantsRepository.ts:createPlantUpsert()` updates existing rows only when `excluded.updated_at >= plants.updated_at`.
- `worker/sync.ts` verifies care-history entries, photo tombstones and photo references after writing, but does not verify ordinary metadata fields such as nickname, notes, reminders, watering interval, misting setting or supplemental-light schedule.
- If a device clock is behind, or an older snapshot is submitted, the UPSERT may be skipped while the endpoint still returns HTTP 200 because the verification predicates do not compare all ordinary fields. The response can therefore look successful while some ordinary edits were not persisted.
- The current server merge does protect append-only care histories and photo tombstones; ordinary LWW metadata remains vulnerable to timestamp skew and equal-timestamp races.

### P1 — migration/health guard does not enforce all safety flags

- `worker/schemaHealth.ts` computes `migrationExecutionBlocked` for pending destructive 0002, duplicate prefixes and ledger conflicts.
- `worker/index.ts` exposes this flag, but sets `schemaReady` from physical missing tables/columns/triggers only.
- `syncRepository.ts:probeWorkerRuntime()` checks `schemaReady`, but does not check `migrationExecutionBlocked`.
- This is not the immediate current failure because the phone reports physical schema gaps. However, after someone manually makes the physical schema look complete while leaving the ledger inconsistent, client sync may be allowed despite the migration execution block. The flag is about migration execution, not necessarily sync safety; this distinction needs explicit semantics and tests.
- More importantly, POST/GET sync handlers do not independently call `inspectD1Schema()`; safety currently depends on every client calling the health probe first. Direct API callers or a future client regression can bypass the client-only gate and hit SQL errors. Add a server-side guard to write endpoints before accepting payloads.

### P1 — photo deletion semantics have a dangerous split

- `worker/migrations/0005_preserve_deleted_photo_tombstones.sql` changes the trigger from deleting rows to setting `plant_photos.deleted_at`.
- `0006_photo_deletion_timestamp.sql` adds that column only in the next migration.
- The trigger body references `plant_photos.deleted_at`; do not permit writes between 0005 and 0006. Test the exact migration sequence on disposable D1.
- Separately, `worker/photos/photoRepository.ts:deletePhoto()` still physically deletes a photo row. The endpoint is described as maintenance/future-facing, but it bypasses the soft-delete tombstone behavior and can remove evidence needed for reconciliation if called. Either make it explicitly tombstone-aware or ensure it is not used by normal clients.
- `savePhoto()` refuses to revive a tombstoned ID, which is a good safety rule, but its initial read and subsequent UPSERT are separate operations. It performs a post-write ownership check; tests should cover concurrent ID collisions and deletion races.

### P1 — local photo upload timestamp is not a true photo-update timestamp

- `uploadLocalPhotos()` passes `photo.createdAt` as `X-Photo-Updated-At`.
- The local `PlantPhoto` model stores `createdAt`, not a dedicated `updatedAt`.
- The server uses that value for LWW comparison. Reusing a photo ID for changed binary content can therefore be treated as stale/unchanged if the cloud row timestamp is later. The current UI generally creates new IDs for new gallery photos, reducing but not eliminating the risk. Introduce a separate binary revision timestamp or content hash if in-place binary replacement is supported.

### P2 — local legacy migration can discard malformed legacy entries

- `migrateLegacyStorage.ts` parses `plantcare_v1`, silently skips non-object entries and entries without valid id/nickname, then commits the migration marker and removes the legacy localStorage key.
- Invalid/unsupported records can therefore be discarded when the migration otherwise succeeds. The JSON parse error path correctly leaves the key untouched, but per-record rejection is not surfaced.
- Before deleting the legacy key, validate that every source record was either migrated or explicitly reported, and retain a backup until verified.

### P2 — local IndexedDB lifecycle and logout deserve explicit safeguards

- IndexedDB uses database version 1 and stores `plants`, `photos`, and `meta`. Upgrade blocking is logged, but the UI may remain in a stale state until the blocking tab closes.
- `clearLocalGarden()` clears all three stores and is documented as a logout action. This is destructive locally. Confirm the product behavior is intentional, ensure it is never called on transient auth/network failure, and warn/backup if unsynced local changes exist.
- `replaceAllPlantRecords()` clears and rewrites the plants store in a single readwrite transaction after merging current records; this protects concurrent local plant edits, but should have fault-injection tests. Photo store is separate and is not cleared by this operation.

### P2 — parsing can hide corrupted JSON state

- `worker/syncPlantsRepository.ts` converts malformed JSON text in histories, notes, reminders and gallery arrays to empty arrays. This avoids crashes but can silently make corrupted persisted fields appear as valid empty data.
- Add corruption counters/diagnostics and reject or quarantine malformed records instead of silently normalizing important user data to empty values.

### P2 — auth and VPN are a separate failure domain

- Auth uses same-origin `/api/auth` via `createAuthClient()`; Worker Better Auth uses `APP_ORIGIN` as `baseURL` and the sole trusted origin.
- VPN may affect DNS/routing, access to Vercel/Worker, IP reputation, or browser privacy behavior. It cannot cause the D1 migration ledger to disagree with the physical schema.
- The supplied web log has `responseReceived:false`, `userPresent:false`, `sessionPresent:false`, `authenticated:false`. That shows no session data was received by the client at that moment, but without Network status/response headers it does not identify VPN as the cause.
- Compare the same browser profile and URL with VPN on/off without clearing site data. Capture only request status, response body shape and whether cookies were included; never share cookie values or tokens.

## Schema and migration consistency checklist

Expected schema used by Worker:
- `app_users`, `plants`, `plant_photos`;
- Better Auth tables `user`, `session`, `account`, `verification`;
- plant columns including `photo_ids`, `deleted_photo_ids`, `misting_enabled`, `supplemental_light`;
- photo columns including `photo_blob`, `deleted_at`;
- trigger `mark_removed_plant_photos`;
- no legacy `cleanup_replaced_plant_photo` or `cleanup_removed_plant_photos`.

The inspected `0001_initial.sql` only creates `app_users`, `plants`, `plant_photos`, and `sync_state`; it does not create Better Auth's `user`, `session`, `account`, or `verification` tables. The audit did not find the migration path that creates those tables in the inspected migration filenames. This is a critical migration inventory gap to resolve: determine whether those tables are provisioned by a separate SQL file, a one-off command, or an untracked production change. Do not assume they are covered by 0001.

## Most likely immediate causal chain

1. Phone performs local edits and persists them to IndexedDB (unless a local transaction fails; check `storageError`).
2. A sync action starts.
3. Client health probe reaches the Worker and reads D1 schema metadata.
4. Required columns/triggers are missing; probe throws a schema mismatch error.
5. `POST /api/sync/plants` is never issued, and photo upload is never reached.
6. The phone continues to hold local changes; the shared D1 does not receive them, and the desktop cannot see them.

This causal chain matches the phone's exact diagnostic report and the current source code.

## Required verification before a production repair

1. Confirm production Worker build marker from `GET /api/health`.
2. Run read-only `wrangler d1 migrations list plantcare-db --remote --config worker/wrangler.toml`.
3. Read-only inspect `sqlite_schema`, `pragma_table_info`, D1 migration ledger, and per-user photo row counts/byte sizes; avoid exporting user content into logs.
4. Produce and verify a D1 backup/export before any schema repair.
5. Reconcile existing table contents and the 0002 history; never rerun 0002.
6. Apply a reviewed forward-only repair migration to a dedicated staging D1 first.
7. Test auth, plant create/update/delete, care history, notes, reminders, gallery add/remove, upload/download, two-device conflict and retry behavior.
8. Add full-row persisted-state verification and server-side schema guards before re-enabling production sync.

## Scope and limitations

This audit is based on source files and the user's diagnostic output. It does not prove the exact live production D1 contents, Worker deployment version, Vercel routing configuration, browser cookie behavior, or whether an individual IndexedDB transaction on the phone succeeded. Those require read-only runtime evidence from the production endpoints and the affected device. No production data was changed.


## Дополнение после сверки с актуальным main (2026-12-04)

Актуальный `main` находится на `947849ac155721d8212f3c2b1163625210d848c6` и включает merge PR #48 (VPN-aware browser session diagnostics). Этот PR добавил диагностические признаки браузера, но не исправляет D1 schema mismatch и не снимает блокировку sync.

Уточнение по Better Auth: в репозитории существует `worker/authMigration.ts` с функцией `runAuthMigrations()`, которая вызывает Better Auth `getMigrations()`/ `runMigrations()`. В индексируемом поиске не найден call site этой функции. Поэтому корректный вывод — механизм миграции существует, но его реальное место вызова/запуска не установлено; отсутствие таблиц нельзя объявлять доказанным только по содержимому `0001_initial.sql`. Необходимо проверить Worker bootstrap, scripts и deployment workflow.

Уточнение по локальной legacy migration: подтверждено, что после прохода по массиву выполняется запись растений/фото и migration marker в одной IndexedDB transaction, а затем удаляется `plantcare_v1`. При этом элементы, которые не являются объектами, и записи без обязательных `id`/ `nickname` пропускаются без счётчика. Следовательно, риск потери именно таких пропущенных записей подтверждён.

Уточнение по trigger sequence: `0005` создаёт trigger с обращением к `plant_photos.deleted_at`, а `0006` добавляет колонку. Это риск только если между этими миграциями допускаются writes или если порядок/применение прерывается; штатный rollout должен исключить пользовательские writes до завершения всей последовательности. Серверная guard нужна, чтобы этот инвариант не зависел только от поведения клиента.

Сравнение refs показывает, что audit branch содержит один commit поверх merge-base `ce3afd4` и отстаёт от текущего main на четыре коммита. Ветка должна быть синхронизирована с актуальным main перед началом code fixes.


## Additional evidence from the 2026-12-06 browser logs

- Desktop IndexedDB initialization completed in 50 ms and reported 28 visible plants. This confirms the desktop browser read its local garden; it does not prove that the phone's IndexedDB or photo Blobs are intact.
- Auth initialization completed with no user/session and the sync orchestrator skipped initialization with `no-authenticated-user`. The old `responseReceived: Boolean(data)` field was misleading: a valid Better Auth `null` response also made it false. Current branch replaces this with explicit HTTP response status, body kind and `no-active-session` vs network/HTTP failure states.
- Phone D1 diagnostics show the cloud schema mismatch independently. It blocks the client before plant GET/POST and photo transfer.
- Wrangler is pinned to `4.120.0`. Cloudflare's current migration comparator orders numeric prefixes and uses lexicographic filename tiebreaking; the two `0004` files have deterministic order and are not, by themselves, a reason to block migration execution. The pending destructive `0002` and observed ledger conflict remain blockers.
