# План восстановления межустройственной синхронизации и безопасного перехода на новую D1

Дата: 2026-12-09  
База: `main` на commit `a5a548f86dc0934974ef79db96aab43e5532833a`  
Рабочая ветка: `fix/account-sync-safe-d1-cutover`

## 1. Целевой результат

Для одного и того же аккаунта PlantCare телефон и компьютер должны видеть один и тот же серверный набор данных:

- растения и пользовательские названия;
- интервалы и история полива, опрыскивания, подкормок;
- индивидуальные заметки и напоминания;
- галерея фотографий вместе с бинарными файлами;
- общие заметки коллекции;
- удаления и tombstones, чтобы удалённые записи не появлялись снова.

Локальная IndexedDB остаётся офлайн-копией. Cloudflare D1 становится общим серверным хранилищем. Сервер определяет принадлежность данных по ID пользователя из Better Auth session, а не по переданному клиентом user ID.

Отдельная цель миграции: экспортировать полный файл с телефона, создать новую чистую D1 для данных сада, импортировать архив один раз и получить все растения и фотографии на обоих устройствах. Старая D1 не удаляется и не очищается.

## 2. Что подтверждено проверкой текущего main

### Уже реализовано

1. Авторизация — Better Auth, email/password. Клиент запрашивает сессию через same-origin `/api/auth/get-session` с `credentials: include` и `cache: no-store`.
2. Vercel проксирует `/api/*` в Cloudflare Worker `plantcare-api.plantcare-tami.workers.dev`.
3. Worker извлекает пользователя из серверной сессии. Записи растений и фотографий привязываются к `user.id`.
4. Растения хранятся локально в IndexedDB (`plants`, `photos`, `meta`) и в D1. Клиент выполняет первичную синхронизацию после проверки аккаунта, отправляет локальные изменения, обновляет данные при возврате во вкладку и периодически получает серверный snapshot раз в 60 секунд.
5. Экспорт v5 включает растения, все записи локальной галереи и бинарные Blob-фотографии (включая неиспользуемые записи), watering snapshots и общие заметки с tombstones. Base64 разбивается на небольшие JSON-чанки; это улучшает читаемость файла, но не сжимает его. Импорт поддерживает форматы v1–v5. Экспорт завершается ошибкой, если у активного растения отсутствует локальный Blob для фото-ссылки.
6. Импорт файла восстанавливает растения и Blob в локальную IndexedDB. Он повышает `updatedAt` импортированных растений, поэтому локальный импорт учитывается как изменение и может инициировать sync.
7. Ветка предыдущего аудита уже слита в main. PR #57 закрыт как merged. CI Run #613 завершился success: `npm ci`, `npm run check` и проверка полной цепочки миграций на изолированной локальной D1 прошли.

### Подтверждённые функциональные пробелы и риски кода

1. **Общие заметки не синхронизируются.** `GlobalNotesScreen.tsx` читает и пишет только `garden:globalCareNotes` в локальную IndexedDB. Они входят в файл экспорта, но Worker не имеет таблицы и API для них.
2. **Better Auth и данные сада используют одну D1.** `worker/auth.ts` передаёт `env.DB` в Better Auth; `worker/sync.ts` использует ту же `env.DB` для `app_users`, `plants` и фото. Если заменить DB на пустую новую базу без отдельного auth binding, существующий аккаунт/сессии не будут доступны.
3. **В текущем конфиге только один D1 binding:** `DB` указывает на существующую базу `plantcare-db`. Удалять или очищать её нельзя.
4. **Миграция `0002_photo_blob.sql` содержит `DROP TABLE IF EXISTS plant_photos`.** Она разрушительна для базы, в которой уже есть фото. Её можно запускать только на заведомо новой пустой D1 в рамках проверенной миграционной цепочки; никогда не запускать повторно на старой production D1.
5. **Worker отдельно от Vercel.** Production Worker деплоится отдельным ручным workflow. Успешный frontend build или merge не доказывает, что production Worker и production D1 готовы.
6. **Метаданные растений и Blob-фотографии синхронизируются разными запросами.** Сбой фото может произойти после записи метаданных в D1. Клиент сейчас превращает это в общую ошибку полного sync. Нужны раздельный учёт подтверждения метаданных и фото, безопасное повторение незавершённых фото-операций и видимый частичный статус.
7. **Текущая стратегия растений — timestamp/LWW плюс объединение истории ухода и фото tombstones.** Её нельзя менять без тестов конкурентного редактирования с двух устройств.
8. **Экспорт v5 создаёт JSON с base64-данными Blob, разбитыми на чанки по 120 символов; это улучшает читаемость файла, но не сжимает его. Импорт ограничен 100 МБ.** Фактический размер пользовательского архива и наличие всех локальных фото должны быть проверены до переключения базы. Фактический размер пользовательского архива и наличие всех локальных фото должны быть проверены до переключения базы.

### Что пока НЕ подтверждено

- Текущий runtime build production Worker.
- Текущая фактическая готовность production D1, список отсутствующих колонок/триггеров и состояние migration ledger.
- Текущая доступность auth session endpoint на production с реального телефона и компьютера.
- Фактические облачные counts/состояние старых фото.
- Что импорт конкретного пользовательского файла полностью укладывается в текущий лимит размера и содержит все ожидаемые Blob.

Production health endpoint не удалось независимо прочитать из этой сессии. Поэтому нельзя утверждать, что production Worker/D1 уже исправны. Исторические diagnostics из предыдущего аудита нельзя считать актуальными runtime-данными.

## 3. Архитектура безопасного перехода на новую базу

**Не переносить Better Auth вместе с данными сада в новую пустую D1.**

Предлагаемая схема:

- `AUTH_DB` — текущая существующая D1, остаётся хранилищем Better Auth (`user`, `session`, `account`, `verification`). Это сохраняет существующий аккаунт и возможность входа тем же email/password.
- `DB` — новая чистая D1 для приложения: `app_users`, `plants`, `plant_photos`, sync state и таблица общих заметок.
- Worker получает пользователя из Better Auth через `AUTH_DB`, затем использует его стабильный `user.id` для всех операций в новой `DB`.
- Старая D1 не очищается и не удаляется. Её старые таблицы растений и фотографий остаются нетронутыми как дополнительный источник восстановления; приложение перестаёт писать в них после переключения.
- Новая D1 создаётся отдельно. Полная цепочка миграций применяется только к ней после проверки, что она действительно пустая. Для старой D1 миграции не запускаются.
- Перед переключением проверяются auth schema и app schema раздельно. Текущий schema guard нужно разделить на проверку `AUTH_DB` и `DB`; он не должен требовать Better Auth таблицы в новой app D1.

Это сохраняет аккаунт без копирования password hashes/session tokens и не смешивает авторизацию с данными сада. Реализация требует отдельного review всех мест, где Worker сейчас использует `env.DB`, включая Better Auth migration helper, health check, sync, photo routes и тесты.

## 4. Порядок реализации

### Этап A — зафиксировать исходные данные и сделать экспорт

1. На телефоне, где находится актуальный сад, выполнить полный экспорт v5 (или v4 из предыдущей production-версии, если в нём подтверждены все Blob).
2. Не выходить из аккаунта, не очищать данные сайта/PWA, не удалять IndexedDB и не переустанавливать PWA.
3. Сохранить файл в двух независимых местах.
4. Проверить файл до миграции:
   - `app = plantcare`, `version = 5` (v1–v4 остаются совместимыми для импорта);
   - `photosIncluded = true`, `photosComplete = true`;
   - число активных растений совпадает с телефоном;
   - число фото и суммарный размер Blob зафиксированы;
   - общие заметки присутствуют;
   - файл успешно повторно читается парсером приложения;
   - размер файла не превышает лимит импорта 100 МБ.
5. Если экспорт не проходит любую проверку — остановить cutover. Сначала восстановить локальные фото/ссылки и повторить экспорт. Нельзя считать архив полным только потому, что браузер скачал JSON.

**Критерий выхода:** есть проверенный полный архив, исходный телефон и его IndexedDB не изменялись.

### Этап B — закрыть технические пробелы в коде

1. Разделить D1 bindings:
   - Better Auth и его миграции работают через `AUTH_DB`;
   - app users/plants/photos/notes работают через `DB`.
2. Переработать Worker schema health:
   - отдельно проверять соединение и обязательные таблицы Better Auth в `AUTH_DB`;
   - отдельно проверять полную app schema в `DB`;
   - возвращать точные диагностические поля без чтения пользовательских строк;
   - блокировать запись при неполной схеме.
3. Добавить серверную модель общих заметок с `user_id`, стабильным `id`, датой, содержимым, `created_at`, `updated_at`, `deleted_at`. Удаление должно быть tombstone, а не физическим исчезновением, чтобы другая копия не воскресила удалённую заметку.
4. Добавить авторизованные GET/POST операции общих заметок. Сервер всегда берёт `user_id` из Better Auth session. Клиент не может читать или менять заметки другого аккаунта.
5. Подключить общие заметки к первичной загрузке, локальным изменениям, pull при возврате во вкладку и импорту/экспорту.
6. Разделить sync status на подтверждение данных растений и состояние фото. Если метаданные уже сохранены, ошибка одной фотографии не должна скрывать этот факт или откатывать подтверждённые растения. Незавершённые фото должны оставаться в локальной очереди и повторяться безопасно по явному retry, при новом изменении или восстановлении сети — без бесконечного частого цикла.
7. Проверить идемпотентность загрузки фото, подтверждение соответствия `photoId + plantId + userId`, удаление через tombstones и обработку частичного успеха.
8. Проверить импорт: в пустой новой app DB режим replace/merge должен загрузить все растения и Blob; общие заметки должны попасть в облако; UI должен показывать отдельные счётчики «растения подтверждены», «фото подтверждены», «заметки подтверждены». При любой ошибке исходный локальный архив/данные не удаляются.

### Этап C — тесты до доступа к production

Обязательные тесты:

1. **Auth separation:** существующая сессия читается из `AUTH_DB`; app записи создаются только в новой `DB`; один и тот же user ID связывает обе базы.
2. **Изоляция аккаунтов:** пользователь A не получает и не изменяет растения, фото и общие заметки пользователя B даже при подстановке чужих ID.
3. **Fresh D1:** вся миграционная цепочка применяется к пустой локальной D1 и schema health становится ready.
4. **Migration safety:** CI явно подтверждает, что миграции запускаются только на disposable empty D1; никакой production D1 в тестах не используется.
5. **Full restore:** v4 архив с растениями, watering history, notes, global notes и Blob импортируется; все количества и байты совпадают.
6. **Large archive:** архив около лимита импорта обрабатывается без повреждения/обрезки; если превышает лимит — понятная ошибка до записи.
7. **Photo partial failure:** падение одной загрузки не теряет растения и не помечает весь набор синхронизированным; повторная отправка восстанавливает фото.
8. **Two-device flow:** устройство A меняет полив, заметку, растение и фото; устройство B получает те же значения и Blob; затем изменение на B возвращается на A.
9. **Concurrent edits:** параллельные изменения двух устройств не теряют историю полива, tombstones, заметки и фото. Проверять реальными последовательностями, а не только unit merge tests.
10. **Account switching/offline:** другой аккаунт не получает локальные данные предыдущего; офлайн изменения остаются на устройстве до подтверждённой отправки.

### Этап D — подготовить новую D1 без переключения пользователей

1. Создать отдельную новую D1; старую не трогать.
2. Проверить, что новая база пустая, и зафиксировать её ID.
3. Применить к новой базе проверенную цепочку миграций один раз. Проверить фактические таблицы, колонки, индексы и триггеры через read-only diagnostics.
4. Добавить новую базу как Worker binding `DB`, а старую — как `AUTH_DB`. Не менять production binding до готовности новой базы и Worker.
5. Развернуть/проверить Worker в изолированном staging-контуре. Staging не должен проксировать запросы в production D1.
6. Проверить `/health`, вход существующим аккаунтом, пустой список сада и тестовый цикл sync на отдельном тестовом аккаунте.

### Этап E — контролируемое переключение и импорт

1. Перед переключением повторно сделать экспорт с телефона и проверить контрольные количества.
2. Переключить production Worker на новую app D1 при сохранении `AUTH_DB` на прежней базе.
3. Проверить health: ожидаемый Worker build, `database=true`, обе схемы готовы, app D1 пустая, auth endpoint отвечает.
4. На телефоне войти тем же существующим аккаунтом. Не создавать новый аккаунт.
5. Импортировать проверенный v4 файл в режиме replace только на целевом устройстве. Это заменяет локальную копию этого устройства; сначала приложение должно показать подтверждение, что файл полный и аккаунт совпадает.
6. Дождаться отдельного подтверждения сервера по всем растениям, фото и общим заметкам. Не считать завершением один только локальный успешный импорт.
7. Открыть компьютер на том же production URL, войти тем же аккаунтом и выполнить pull. Сверить количество растений, ID, историю полива, заметки, число фото и возможность открыть каждый Blob.
8. Изменить тестовое растение на компьютере и проверить возврат изменения на телефон. Повторить в обратном направлении.
9. Только после успешных проверок объявить cutover завершённым.

### Этап F — период наблюдения и восстановление

1. Старую D1 не удалять и не очищать в период наблюдения.
2. Не направлять приложение обратно на старую app DB автоматически: это создаст две расходящиеся базы.
3. Если новая база не прошла проверки, остановить sync, сохранить обе базы и локальный архив; решение о возврате Worker binding принимать только после определения, где находятся последние подтверждённые изменения.
4. Если после cutover обнаружились отсутствующие данные, сначала сверить backup, старую D1 и новую D1 read-only, затем импортировать только недостающие записи контролируемым способом.
5. Удаление старой D1 возможно только после отдельного решения пользователя и подтверждения нескольких полных экспортов/проверок.

## 5. Что не делать

- Не запускать `wrangler d1 migrations apply` на текущей production D1.
- Не запускать `0002_photo_blob.sql` повторно на старой базе: она удаляет и пересоздаёт `plant_photos`.
- Не менять существующий `database_id` до создания и проверки новой D1.
- Не удалять localStorage, IndexedDB, фотографии, старую D1 или старые облачные строки.
- Не выполнять массовую очистку, дедупликацию или перепривязку фото по догадке.
- Не считать успешный Vercel Preview доказательством работы production Worker.
- Не считать статус «импорт завершён» доказательством облачной синхронизации, пока сервер не подтвердил каждую категорию данных.

## 6. Критерии готовности

Работа считается завершённой только когда одновременно выполнено всё:

- вход тем же аккаунтом работает на телефоне и компьютере;
- обе сессии имеют один и тот же стабильный Better Auth user ID;
- обе установки читают одну новую app D1 через один production Worker;
- изменения растений и ухода появляются на втором устройстве в пределах текущего цикла обновления (при открытой вкладке — до 60 секунд; при возврате во вкладку — после refresh);
- фото загружаются и скачиваются как Blob, а не только показываются ссылками;
- индивидуальные и общие заметки синхронизируются, включая удаления;
- импорт проверенного архива заполняет новую базу и подтверждается сервером;
- CI проходит unit/integration, worker typecheck, build, fresh-D1 migration и two-device integration tests;
- старая D1 и исходная локальная копия не уничтожены.

## 7. Текущая точка

- Новая ветка создана от актуального `main`: `fix/account-sync-safe-d1-cutover`.
- В этой ветке зафиксирован данный план. Production Worker, D1 bindings, миграции и пользовательские локальные данные не менялись.
- Следующий кодовый шаг: разделить `AUTH_DB` и app `DB` с тестами, затем добавить синхронизацию общих заметок и безопасную обработку частичных результатов фото.
- Production health, фактическая схема старой D1 и полнота пользовательского экспорта остаются обязательными проверками до cutover.

---

## Implementation status — 2026-12-09

### Completed in branch `fix/account-sync-safe-d1-cutover`

- Better Auth uses `AUTH_DB ?? DB`; garden API handlers continue using `DB`.
- `worker/wrangler.toml` now binds the existing `plantcare-db` to `AUTH_DB` and the supplied `plantcare-garden-data` UUID to `DB`.
- Schema health checks the app schema and Better Auth schema separately.
- Migration `0007_global_care_notes.sql`, account-scoped GET/POST endpoints, and deletion tombstones are implemented.
- Global notes are stored per account locally, reconciled with the server, and retried on focus/online without a tight retry loop. Logout does not delete cloud notes.
- Backup serialization preserves global-note tombstones.
- PR #58 is open and marked ready for review; it has not been merged. No production D1 migration, Worker deployment, production data import, or PR merge has been performed.

### Latest verified automation

- Branch HEAD before the latest workflow hardening: `9e88e620b335a739a31b1edcfcb26b4fb6ab7c14`.
- CI run #670 passed: tests, type checks, production build, and the full migration chain against an isolated local D1.
- Vercel Preview for that commit reported Ready. This verifies the frontend Preview only, not Cloudflare Worker/D1 runtime.
- The production Worker workflow was hardened in the next commit to **fail verification** unless `schemaReady`, `appSchemaReady`, and `authSchemaReady` are all true. This prevents a deployment with incomplete schemas from being reported as successful. It does not automatically run migrations.
- Current head `5869cbee64c5537aa3adcb7fa708389162cd7195` passed CI push #738 and PR #739: 260 tests passed, 0 failed; frontend and Worker type checks, production build, and complete local D1 migration chain all passed. Vercel Preview also passed. These checks do not validate remote production D1 or the phone archive.
- User confirmed that `plantcare-garden-data` is the intended new D1. The repository UUID matches the supplied ID; database emptiness and remote migration state still require a read-only check.
- User subsequently reported creating GitHub Environment secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` for Worker deployment. Their values are never stored in the repository or chat. The new remote D1 migration workflow requires a separate `CLOUDFLARE_D1_API_TOKEN` with D1 Edit permission; the Workers Editor token is not assumed to grant D1 write access.

### Remaining stages — do not skip or reorder

1. **Confirm the new D1 in Cloudflare.** In Storage & databases → D1, open `plantcare-garden-data` and verify its UUID is exactly `4b4c5813-7736-4924-98fa-965912eb6319`. Do not touch `plantcare-db`.
2. **Verify the new D1 is empty.** Use read-only inspection only. If it contains application tables or user data, stop and report the table list; do not apply migrations.
3. **Check migration plan.** Use the read-only preflight in GitHub Actions workflow `Migrate production garden D1`; it confirms the exact configured database and refuses to continue if the remote table list is not empty.
4. **Back up the phone garden before any import or cutover.** Export v5 from the current branch after it is available in the app, or use a verified complete v4 export from the currently deployed version. Keep two copies and verify `photosIncluded=true`, `photosComplete=true`, plant/photo counts, global notes, and archive size. Do not clear browser data, IndexedDB, or log out.
5. **Apply migrations to the new D1 only.** Only after the complete phone backup has been checked, run GitHub Actions → `Migrate production garden D1` from `main` and explicitly enable `confirm_remote_migrations`. The workflow rechecks that the new DB contains only `_cf_KV`, then applies the full chain 0001–0007. Never target the old `plantcare-db`; migration 0002 drops and recreates `plant_photos`.
6. **Verify the migrated schema.** The workflow verifies the complete migration ledger and required garden tables. After Worker deployment, `/api/health` additionally checks required columns, indexes/triggers as implemented, both database schemas, and pending migrations.
7. **Credentials.** The user reported that `CLOUDFLARE_API_TOKEN` (Workers Editor) and `CLOUDFLARE_ACCOUNT_ID` were added to the GitHub `production` Environment for Worker deployment. The separate migration workflow requires `CLOUDFLARE_D1_API_TOKEN` with D1 Edit permission and the same Account ID. Add it under GitHub → Settings → Environments → `production` → Environment secrets. Do not paste tokens into chat, commits, or repository variables; do not expand the Worker token just to grant D1 writes.
8. **Merge only after gates 1–7.** PR #58 must have current green CI and reviewed code before merge. The user performs the merge; no automatic merge is authorized. The remote migration workflow is intentionally dispatched only after the phone backup is verified.
9. **Deploy Worker manually from GitHub Actions.** After merge, open Actions → Deploy production Cloudflare Worker → Run workflow. First run validation with confirmation disabled if you want a no-deploy check. For actual rollout, select the explicit production confirmation only after migrations and secrets are verified. The workflow checks out `main`, validates, deploys Wrangler config, and calls the live `/api/health`.
10. **Check live runtime before importing.** Require `workerBuild=account-sync-auth-db-global-notes-v1`, `database=true`, `schemaReady=true`, `appSchemaReady=true`, and `authSchemaReady=true`. Verify existing account login/session still works. If any check fails, stop; do not import and do not clear local data.
11. **Import from the phone.** On the phone only, sign in with the existing account and import the verified v5 backup (or verified complete v4 archive). Wait for server-confirmed counts for plants, photos/blobs, and global notes. A local “import complete” message alone is not sufficient.
12. **Verify desktop and reverse sync.** Sign in on desktop with the same account. Compare plant IDs/counts, watering/fertilizing/misting history, individual and global notes, photo counts, and actual photo opening. Make a controlled test edit on desktop and verify it returns to phone; repeat in the other direction.
13. **Observe and preserve rollback sources.** Keep the old D1 and original phone data intact. Do not point the app back to the old garden DB automatically if issues arise; first compare confirmed changes and backups read-only. Delete old data only after a separate explicit decision.

### Safety boundaries

- No command should target the old `plantcare-db` for migrations or writes during this cutover.
- Do not run `0002_photo_blob.sql` against the existing database.
- Do not deploy before the new app D1 migrations are complete and verified.
- Do not import until live health and auth are verified.
- Do not clear IndexedDB, localStorage, photos, or the old D1.
- No Cloudflare migration or Worker deployment has been executed by this code work.

---

## Implementation status — 2026-12-10 (stages 5–7 preparation)

### Backup implementation audited in the current branch

- `src/features/backup/backup.ts` sets `BACKUP_VERSION = 5`.
- The export UI reads all plant records with `getAllPlantRecords()` and all photo records with `getAllPlantPhotos()` before calling `createFullBackup`; it also passes global notes.
- Export validates every active plant photo reference against a local photo record with the matching plant ID, rejects duplicate/empty photo IDs and invalid/missing Blob values, and serializes every local photo record, including unreferenced records that may be needed for recovery.
- The backup stores watering snapshots and global notes including deletion tombstones. Base64 photo data is split into 120-character JSON chunks; this is not compression and does not reduce the actual archive size.
- The parser validates base64 syntax and decoded byte length, rejects duplicate photo IDs and missing active-plant photo references, restores actual Blob objects, and accepts legacy versions v1–v4.
- Export and import now share the same strict 100 MiB limit: an archive too large for import is rejected before download. The current main-branch v4 export also reads all local plant records and photo rows. The actual user's exported archive has not yet been received or inspected; archive completeness and size therefore remain a user-data acceptance gate, not a completed fact.

### Production D1 migration workflow added

- Added `.github/workflows/migrate-production-garden-d1.yml`.
- It runs only by manual dispatch from `main`; the remote migration job requires the explicit `confirm_remote_migrations` checkbox.
- It first reruns tests, type checks, production build, and the complete migration chain against isolated local D1.
- Before any remote write, it verifies the exact Wrangler binding names and UUIDs, then runs a read-only table inspection. It refuses to continue unless the new garden database contains only the Cloudflare system table `_cf_KV`.
- It applies migrations only to `plantcare-garden-data`, then verifies the full eight-file migration ledger (both `0004` migrations included) and required garden tables.
- The workflow requires `CLOUDFLARE_D1_API_TOKEN` with D1 Edit permission plus `CLOUDFLARE_ACCOUNT_ID`. This is deliberately separate from the Worker deployment token. No remote migration has been run.

### Production preparation status

- The Worker deployment remains a separate manual workflow with its own explicit production confirmation. It deploys the Worker only after validation and fails health verification unless both database schemas and the full app migration ledger are ready.
- The Worker workflow requires `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`; the user reported these were added to the GitHub `production` Environment.
- The new D1 migration workflow still needs the separate `CLOUDFLARE_D1_API_TOKEN` secret before it can perform remote migrations.
- PR #58 has not been merged. No production D1 migration, Worker deployment, phone import, old-D1 write, or IndexedDB clearing has been performed.

### Remaining acceptance gates

1. Inspect the actual phone backup file and verify version, active plant count, photo count, total photo bytes, `photosIncluded`, `photosComplete`, watering snapshots, global notes, and size ≤100 MiB. Keep two copies. If the file is absent/incomplete/too large, stop before remote migration.
2. After the latest CI succeeds and the PR is reviewed, the user decides whether to merge PR #58.
3. Add the separate D1-scoped `CLOUDFLARE_D1_API_TOKEN` secret; do not broaden or reuse the Workers Editor token unless its permissions are independently verified.
4. Run the manual D1 migration workflow only after the backup is verified and the checkbox is explicitly confirmed.
5. Verify the remote migration workflow succeeded; then manually deploy the production Worker and require the live health checks to pass.
6. Only after live health and existing-account login are verified may the phone archive be imported.


### Latest verified PR status

- PR #58 is open, ready for review, mergeable, and not merged.
- Current head: `5869cbee64c5537aa3adcb7fa708389162cd7195`.
- CI push #738 and PR #739: success; 260/260 tests passed; frontend and Worker type checks passed; production build passed; migrations 0001–0007 applied and listed against isolated local garden D1.
- Vercel Preview for the current head: success.
- The PR has not been merged. No production migration, Worker deployment, or phone import has been performed.

---

## Implementation status — 2026-12-10 (stages 8–11 code-side hardening)

- Backup import now waits for explicit account-scoped global-note cloud confirmation and for `syncNow()` to finish the full garden sync before the UI reports import success. Garden sync includes the second metadata confirmation, photo membership verification, photo Blob upload, and local binary integrity checks.
- If cloud confirmation fails, the import reports an error while retaining the successfully restored local IndexedDB data; it does not clear the phone's local data.
- `useGardenAutoSync` now returns the active sync promise to concurrent callers and waits for any queued follow-up pass. This prevents a caller from receiving a premature `{ ok: true }` while a queued upload is still pending.
- Global notes expose a boolean result from `syncCloud()` so backup import can distinguish server confirmation from a local-only save.
- CI push run #752 on commit `5589b1d273a3f55810909b1a0c2bb483100185fd` passed: 262 tests passed, 0 failed; frontend and Worker type checks passed; production build passed; the full migration chain was checked against isolated local garden D1 (`No migrations to apply`).
- Vercel Preview for the same commit succeeded.

### Physical cutover and two-device acceptance — still not executed

- No actual phone backup file has been supplied in this conversation, so its completeness, plant/photo counts, byte totals, watering snapshots, and global-note contents have not been verified.
- PR #58 has not been merged. The new production D1 has not been migrated remotely, and the production Worker has not been deployed.
- No data has been imported into the new production D1. No desktop login or live phone↔desktop round-trip has been performed.
- These are external acceptance gates, not code tasks that can safely be marked complete from CI or Preview. They require the verified phone archive and the user's explicit production rollout decision.

### Remaining real-world sequence

1. Obtain and inspect the actual full phone backup (v5 preferred; v4 only if proven complete), keep two copies, and verify all counts/flags/size.
2. Confirm `CLOUDFLARE_D1_API_TOKEN` with D1 Edit is present in GitHub Environment `production`.
3. User reviews and merges PR #58; this branch is not auto-merged.
4. From `main`, manually run `Migrate production garden D1` with the explicit confirmation checkbox. Verify the run and all migration checks succeed.
5. Manually run `Deploy production Cloudflare Worker` with the explicit production confirmation. Verify live `/api/health`, existing account login, and the expected Worker build before importing.
6. On the phone, import the verified archive while signed in to the existing account. The UI now waits for server confirmation of garden/photo and global-note sync; if it fails, local restored data remains intact.
7. On desktop, sign in to the same account and verify plant IDs/counts, all care histories, notes/tombstones, and opening actual photos. Then perform one desktop edit and one phone edit and confirm both directions.
8. Observe sync for at least 24–48 hours. Keep the old D1 and original phone IndexedDB unchanged throughout; do not perform rollback by simply switching DB bindings.
### Prior Library archive audit (not eligible for cutover)

- A previously saved Library file `Вставленный текст(20261209-122829).txt` was inspected. It is backup format v2, exported 2026-12-06, contains 28 active plants and 2 global notes, but has no photo payload array, `photosIncluded`, `photosComplete`, or watering snapshots. The plants contain 34 distinct photo references.
- This v2 file is not a full migration backup and must not be used as the cutover archive. Preserve it as a historical reference only. A fresh full v5 export from the phone is still required.

---

## Implementation status — 2026-12-10 follow-up audit

### Fixed in the current branch

- Push and pull now share one active-operation Promise. A push/import request arriving during a pull is queued, and the waiting caller does not resolve until the queued push is acknowledged.
- Added behavioural tests for the pull → queued-push completion contract, including propagation of queued-push failure.
- Backup parsing now rejects a photo whose `plantId` conflicts with the active plant that references its ID, and rejects orphan photo rows whose plant record does not exist. Unreferenced photo rows for existing plants remain preserved in the archive.
- Full backup export estimates the pretty-printed JSON size, Base64 chunk overhead, photo metadata, and watering snapshots before allocating Base64 copies of all Blobs. The final serialized file-size guard remains in place.
- Better Auth health inspection now checks the required login/session/account columns in `AUTH_DB`, including the password-hash column, in addition to checking required tables. Missing auth columns are returned in Worker diagnostics.
- Production Worker deployment now requires a read-only preflight of both real production D1 databases before `wrangler deploy`: exact reviewed binding names/UUIDs, exact garden migration ledger, required app/auth tables and columns, and safe photo tombstone triggers.
- The production migration preflight rejects unexpected schema objects, not only unexpected tables.
- CI syntax-checks the production preflight script.
- Corrected the logout warning so it no longer incorrectly claims that JSON backups omit binary photos.

### Still requires external/user-controlled verification

- A current full v5 phone archive must be exported and inspected. No code change can prove the actual phone's IndexedDB contents or recover missing Blobs.
- The production secret `CLOUDFLARE_D1_API_TOKEN` must be added to the GitHub `production` Environment. The deployment workflow now deliberately blocks without it; do not paste the token into chat or commit it.
- The latest GitHub Vercel status currently fails with a `build-rate-limit` URL on the Hobby plan. This is a Vercel build quota/platform check, not an application test failure. No paid upgrade was requested. GitHub still reports the PR branch as mergeable; whether the failed Vercel status blocks merge depends on repository branch-protection rules, which this connection cannot inspect.
- No remote D1 migration, production Worker deployment, phone import, desktop round-trip, or 24–48 hour observation has been performed.
- The production cutover must still be performed only after the PR is merged and the full phone archive is verified. The old auth D1 and phone IndexedDB remain untouched.

### Current acceptance rule

The branch is ready for merge only after the latest CI run passes. Merge readiness does not mean production cutover is complete. After merge, production migration/deployment and real-device acceptance remain separate gated operations.


### Additional ownership-safety correction

- A populated local IndexedDB without an owner marker is no longer silently assigned to whichever account happens to sign in first. Sync stays blocked and the app opens the account/data sheet with an explicit “Это мой сад — привязать к аккаунту” confirmation.
- An empty local installation may still claim the signed-in account automatically.
- If the local garden is unclaimed or belongs to another account, logout preserves local plants, photos, global notes, and the ownership marker so the user can sign into the correct account. Normal logout after a confirmed sync continues to clear the local copy.
- The ownership confirmation is rejected if the authenticated account changes while the confirmation is being processed.
