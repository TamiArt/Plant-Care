# PlantCare — поэтапный план восстановления сохранения и синхронизации данных

**Базовая версия для анализа:** `main` commit `c6c23e700c02e84b433b89e91b381c91d26e98af` (2026-12-04).  
**Рабочая ветка:** `audit/data-persistence-and-sync-integrity`.  
**Режим:** сначала безопасная диагностика и исправления кода; production D1 и production deploy не затрагивать без отдельного согласования.

## Цель и критерии безопасности

Восстановить надёжное сохранение сада на телефоне и синхронизацию между устройствами, не потеряв ни одного локального растения, заметки, истории ухода или Blob-фотографии.

Неприкосновенные ограничения:
- Не очищать IndexedDB/localStorage, не предлагать очистку данных сайта или переустановку PWA.
- Не выполнять force-push, автоматическую перепривязку фото, удаление/перезапись Blob или принудительную отправку старого снимка.
- Не запускать `wrangler d1 migrations apply` на production, пока история миграций и фактическая схема не reconciled.
- Никогда не запускать повторно `0002_photo_blob.sql` на production: файл содержит `DROP TABLE IF EXISTS plant_photos`.
- Не менять production Worker, D1 и Vercel deployment в рамках обычных code commits. Сначала тесты и отдельное разрешение на rollout.

## Что подтверждено в текущем main

1. Клиентские `syncPlantsWithCloud()` и `getPlantsFromCloud()` вызывают `probeWorkerRuntime()` до запроса `/api/sync/plants`. При неполной схеме проверка останавливает push/pull до отправки payload. Это соответствует диагностике телефона.
2. Локальная запись сада идёт через IndexedDB отдельно от облачного sync. Поэтому сообщение о schema mismatch не доказывает, что локальная транзакция не состоялась; локальную запись нужно проверять read-back на самом устройстве.
3. `worker/sync.ts` после UPSERT проверяет истории ухода и фото-связи/tombstones, но не сравнивает все обычные поля растения. Условие UPSERT использует `excluded.updated_at >= plants.updated_at`; старые часы/снимок могут привести к пропуску обновления обычных полей при внешне успешном ответе.
4. GET/POST plant sync не выполняют собственную проверку схемы на сервере. Client-side probe — не граница безопасности для API.
5. Синхронизация plant metadata и binary photos — разные операции. При ошибке upload metadata уже может быть сохранена, а Blob — нет.
6. `savePhoto()` использует LWW по `updated_at`; клиент передаёт `photo.createdAt` как `X-Photo-Updated-At`. Для обновления Blob под существующим ID это ненадёжная версия.
7. `deletePhoto()` физически удаляет строку из `plant_photos`, в обход soft-delete tombstone-модели. Проверить все callers и сделать обычный API deletion tombstone-aware либо закрыть неиспользуемый endpoint.
8. `migrateLegacyStorage()` пропускает невалидные записи, но затем может отметить миграцию завершённой и удалить исходный `plantcare_v1`. До удаления ключа необходимы полный отчёт и проверка, что каждая запись перенесена или сохранена для ручного восстановления.
9. `clearLocalGarden()` очищает stores `plants`, `photos`, `meta`. Нужна проверка всех call sites и защита от очистки при transient auth/network errors и наличии unsynced изменений.
10. Миграция `0005_preserve_deleted_photo_tombstones.sql` создаёт trigger, обращающийся к `plant_photos.deleted_at`, а колонка добавляется миграцией `0006`. При штатном последовательном применении между ними не должно быть пользовательских writes; серверная schema guard должна закрыть такой промежуточный интервал.
11. `schemaHealth.ts` считает повторяющиеся префиксы двух файлов `0004` блокирующим фактором для миграций. Фактическое поведение необходимо сверить с используемой версией Wrangler и журналом D1; исторические файлы не переименовывать наугад.
12. `worker/authMigration.ts` содержит helper для получения/запуска Better Auth migrations. В текущем индексируемом поиске не найдено место вызова. Это требует отдельной проверки startup/deploy scripts; нельзя считать отсутствие Better Auth таблиц доказанным только по `0001_initial.sql`.

## Полная резервная копия локального сада — реализуется в отдельной ветке

- Формат v1/v2 сохраняет метаданные растений и заметки, но не включает Blob из IndexedDB. Такой файл не является полной резервной копией фотографий.
- Формат v3 включает бинарные фотографии как Base64 вместе с ID, plantId, MIME type, размерами, датой и исходной длиной Blob.
- Экспорт обязан завершаться ошибкой, если растение ссылается на отсутствующий/пустой Blob; неполная копия не должна скачиваться как успешная.
- Импорт сначала валидирует весь JSON, уникальность ID, владельца каждой фотографии и наличие Blob для каждой активной ссылки; только затем одной IndexedDB-транзакцией записывает plants + photos.
- Старые v1/v2 файлы остаются импортируемыми, но UI явно предупреждает, что бинарных фотографий в них нет.
- Восстановление на другом устройстве создаёт локальные Blob в IndexedDB этого устройства. Для появления фотографий в облачной D1 после восстановления потребуется отдельная успешная синхронизация; сам импорт JSON не изменяет D1.
- Ни экспорт, ни импорт резервной копии не удаляет и не меняет данные на исходном телефоне.

## Этап 0. Зафиксировать состояние и защитить данные — P0

**Задачи**
- Зафиксировать точный production Worker build marker и ответ health endpoint (без персональных данных).
- Получить read-only диагностику D1: таблицы/колонки, triggers, `d1_migrations`, число записей фото и суммарные размеры Blob; не выводить содержимое Blob и пользовательские данные в логи.
- На телефоне проверить локальную сохранность: наличие растений/фото в UI, результат IndexedDB read-back после тестового изменения, состояние `storageError`, наличие локальных unsynced изменений. Не менять существующие записи.
- Отдельно собрать статус `/api/auth/get-session`: HTTP status, response shape и факт наличия cookie, без значений cookie/token.
- Создать D1 backup/export и проверить, что его можно прочитать/восстановить в отдельной базе. Сам факт создания backup недостаточен.

**Выходной артефакт:** read-only inventory + проверенная резервная копия + локальный отчёт телефона.

**Gate:** пока не доказана сохранность локальных данных и backup, никаких миграций, очисток и production writes.

## Этап 1. Закрыть опасные API пути — P0

**Изменения кода**
- Вынести единый server-side schema readiness guard и вызывать его до любых чтений/записей в plant sync и photo binary endpoints.
- При несовместимой схеме возвращать стабильный диагностический ответ (например, `503 schema_not_ready`) с перечнем безопасных schema metadata issues; не запускать SQL, способный частично изменить данные.
- Разделить понятия:
  - `schemaReady`: физическая схема достаточна для конкретной операции;
  - `migrationExecutionBlocked`: запрещено запускать автоматический набор миграций;
  - `migrationLedgerConsistent`: журнал согласуется с физической схемой.
- Health endpoint должен возвращать эти статусы независимо. Нельзя считать, что блокировка миграций всегда означает блокировку безопасного чтения; нельзя разрешать writes при физически неполной схеме.
- Учитывать разные требования GET plants, POST plants, GET photo, PUT photo, DELETE photo, photo diagnostics. Read-only диагностика не должна требовать отсутствующих полей, если может работать безопасно.

**Тесты**
- Каждая sync/photo route при missing column/trigger возвращает контролируемый 503 до первого D1 write.
- При готовой схеме операции проходят.
- Ошибки авторизации остаются 401 и не маскируются под schema errors.

**Gate:** ни один API route не может обойти серверную проверку схемы.

## Этап 2. Разобрать и безопасно согласовать D1 migration history — P0

**Сначала только read-only**
- Сверить физические DDL `sqlite_schema`, `PRAGMA table_info`, triggers, индексы, foreign keys и `d1_migrations`.
- Проверить наличие `photo_blob`, `deleted_at`, фактических photo rows/Blob sizes и следов старого trigger.
- Проверить, выполнялась ли `0002` вне ledger. Наличие артефактов — сильный признак, но не доказательство полного состояния миграции.
- Подтверждено по закреплённому Wrangler `4.120.0` и исходнику Cloudflare Workers SDK: миграции сортируются по числовому префиксу, затем лексикографически при равенстве. Два `0004` детерминированно идут `0004_care_preferences.sql` → `0004_photo_deletion_tombstones.sql`; это предупреждение, но не самостоятельный блокер. Порядок дополнительно проверяется локальным D1 в CI.
- Проверить, как и когда вызывается `runAuthMigrations()`, какие Better Auth tables реально существуют и какой процесс ими управляет.

**После backup — staging-only repair design**
- Не воспроизводить `0002`; подготовить forward-only repair, согласованный с фактическим состоянием каждой таблицы и данными.
- Не подделывать migration ledger до подтверждения эквивалентности фактической схемы и каждого SQL side effect.
- Проверить переход tombstones: колонка `deleted_at` должна существовать до включения trigger, который её использует.
- Устранить duplicate-version проблему без переименования уже применённых файлов; выбрать совместимый с Wrangler способ для будущих migration versions.
- Прогнать repair на копии D1 с проверкой row counts, blob lengths, trigger behavior и повторного запуска (idempotency).

**Gate:** staging repair не теряет ни одной строки/Blob, миграционный ledger согласован, повторное выполнение безопасно. Только после этого отдельное согласование production repair.

## Этап 3. Сделать сохранение plant metadata проверяемым — P1

**Изменения кода**
- Пересмотреть LWW по клиентскому `updatedAt`: клиентские часы не должны быть единственным источником порядка изменений.
- Выбрать и документировать конфликтную модель: серверная revision/version или field-level merge с предсказуемыми правилами. Не заменять это простым unconditional overwrite.
- Проверять persisted state по всем пользовательским полям: имена, описания, emoji, интервалы, watering/misting/fertilizing histories, supplemental light, location, notes, reminders, externalTaxon, photo references и tombstones.
- При конфликте/неполном сохранении возвращать явный retryable conflict с безопасным описанием; не отвечать success только потому, что строка существует.
- Сохранить необратимость plant/photo tombstones и защиту от восстановления удалённых записей устаревшим устройством.
- Ограничить payload size/число растений и валидировать вложенные поля, чтобы некорректный payload не превращался в тихие пустые массивы.

**Тесты**
- Устройство с часами на несколько дней назад; равные timestamps; параллельные updates с двух устройств; update заметок при более новом серверном timestamp; удаление и устаревший active snapshot.
- Проверка каждого поля после повторного чтения из D1.
- HTTP 200 только если все заявленные инварианты действительно подтверждены.

## Этап 4. Восстановить целостность фото-галереи — P1

**Изменения кода**
- Согласовать единый жизненный цикл фото: local Blob → metadata reference → binary upload → server read-back → confirmed state.
- Сохранить локальные Blob до подтверждённой облачной копии; ошибка upload не должна удалять/перепривязывать локальное фото.
- Перевести обычное удаление на tombstone; физическое удаление оставить только отдельной защищённой retention/maintenance процедурой после проверки ссылок и срока хранения.
- Добавить независимую версию бинарного содержимого: content hash и/или revision, не использовать `createdAt` как update timestamp.
- Сделать upload идемпотентным и защитить от гонок между preflight ownership check, upsert и tombstone.
- После каждого upload проверить не только metadata ownership, но и наличие Blob, размер и hash.
- Оставить HTTP 409 для реального ownership/tombstone conflict; не делать автоматическую перепривязку.

**Тесты**
- Фото с новым ID, повторная загрузка того же Blob, обновление Blob под тем же ID, обрыв сети после metadata, обрыв после Blob, удаление на устройстве A и stale upload с устройства B, collision ID и cross-plant ownership.
- Подтверждение, что локальный Blob остаётся доступным при любой неудаче.

## Этап 5. Защитить локальную IndexedDB и legacy migration — P1

**Изменения кода**
- Для `migrateLegacyStorage()`: посчитать source records, migrated records, skipped records, invalid photos; не ставить migration marker и не удалять `plantcare_v1`, если есть неперенесённые записи.
- Сохранить исходный localStorage payload до успешной проверки read-back из IndexedDB; повторный запуск должен быть идемпотентным и не создавать дубликаты фото.
- Проверить все call sites `clearLocalGarden()`; не вызывать очистку при потере сессии, сетевой ошибке или ошибке облачной синхронизации.
- Перед logout показывать понятное предупреждение при несинхронизированных изменениях; очистка локальных stores — только явное действие пользователя с подтверждением.
- Проверить транзакции plant + photos, quota errors, blocked IndexedDB upgrade, multi-tab writes, read-after-write и сохранность notes/reminders.

**Тесты**
- Fault injection при записи растения, Blob и migration marker; повреждённые/частично валидные legacy записи; quota exceeded; logout offline; transient auth failure; повторная миграция.

## Этап 6. Разделить диагностику авторизации и синхронизации — P2

- Проверить same-origin routing `/api/auth`, Better Auth baseURL/trusted origins, cookie attributes, credentials mode и фактический response status.
- Сопоставить VPN on/off в том же браузерном профиле без очистки site data.
- Auth failure должен останавливать cloud sync, но не блокировать локальную запись в IndexedDB и не инициировать очистку сада.
- Не логировать cookie, session token, email и содержимое пользовательских записей.

**Gate:** auth 401/network failures диагностируются отдельно от D1 schema errors и не вызывают destructive side effects.

## Этап 7. Интеграционные тесты и rollout — P0/P1

Обязательная staging matrix:
- Чистая установка и upgrade существующей D1.
- Два устройства: create/update/delete, offline edits, clock skew, одновременные изменения.
- Полный цикл фото: add/read/replace/delete/retry и все точки сетевого обрыва.
- Legacy migration с валидными, невалидными и частично повреждёнными данными.
- Logout/login при unsynced changes.
- Auth с VPN on/off и истёкшей сессией.
- Повторная синхронизация после временной ошибки не создаёт дубликатов и не теряет данные.

**Порядок rollout**
1. Merge только после CI и review.
2. Staging Worker + disposable/staging D1; production D1 не использовать для тестов.
3. Проверить read-only health и полный smoke test.
4. Отдельно получить согласование на production backup + repair.
5. Применять только согласованный forward-only repair; после каждого шага повторять read-only schema/data checks.
6. Деплоить Worker, затем проверить build marker, health, auth, plant sync и photo sync.
7. Включать синхронизацию постепенно; наблюдать ошибки и сохранять rollback plan, не откатывая destructive D1 schema.

## Очерёдность реализации в рабочей ветке

1. Обновить аудит по актуальному `main`, устранить неподтверждённые формулировки и добавить этот roadmap.
2. Реализовать server-side schema guard + тесты (Этап 1).
3. Реализовать строгую проверку persisted plant state и conflict semantics (Этап 3).
4. Исправить photo lifecycle/versioning/tombstones (Этап 4).
5. Исправить legacy migration и logout safety (Этап 5).
6. Уточнить auth startup/migrations и diagnostics (Этап 6).
7. Прогнать полную тестовую матрицу и staging validation (Этап 7).
8. Только после отдельного согласования — план восстановления production D1 (Этап 2) и rollout.

## Выполнение Этапа 0 — текущая фиксация

- [x] Сверена конфигурация Worker: binding `DB`, D1 `plantcare-db`, ID `55937f6a-40ff-4cc9-b9d5-1ae53031e289`.
- [x] Проверен код health endpoint: только connectivity/schema metadata; пользовательские строки и Blob не читаются.
- [x] Проверен photo diagnostics: требует авторизацию; при неполной схеме возвращает 503 до запросов галереи; при готовой схеме проверяет ссылки и длину Blob, но не hash содержимого.
- [x] Установлена структура IndexedDB из исходников: `plantcare`, version 1, stores `plants`, `photos`, `meta`.
- [x] Подготовлен `docs/PLANTCARE_STAGE_0_DIAGNOSTICS.md`: read-only SQL inventory, IndexedDB read-back, auth probe, backup/restore rehearsal.
- [ ] Получить live `/api/health` — не удалось из текущего окружения из-за DNS/network resolution; исходник не подтверждает deployed runtime.
- [ ] Получить read-only D1 inventory — Cloudflare D1 connection недоступен через подключённые инструменты; remote SQL не выполнялся.
- [ ] Получить phone IndexedDB read-back и auth status — нет доступа к browser profile телефона из этой сессии.
- [ ] Создать D1 export и успешно восстановить его в disposable D1.

**Gate Этапа 0 остаётся закрытым:** отсутствуют live D1 evidence, phone read-back и verified backup. Миграции, production writes и deploy не выполнялись.

## Текущее состояние выполнения

- [x] Проверен актуальный `main` и его commit SHA.
- [x] Подтверждено, что PR #49 — документационный Draft, не merged.
- [x] Проверены основные sync, schema health, photo repository/routes, IndexedDB и legacy migration файлы.
- [x] Обнаружено, что ветка аудита отстаёт от актуального main на четыре коммита; планируется синхронизировать её без потери аудита.
- [ ] Получить production read-only inventory и проверить backup.
- [ ] Реализовать и протестировать server-side schema guard.
- [ ] Исправить persisted-state verification/conflict handling.
- [ ] Исправить photo lifecycle и binary revision.
- [ ] Исправить legacy migration/logout safeguards.
- [ ] Провести staging D1 repair rehearsal и полный smoke test.
- [ ] Получить отдельное разрешение перед любыми production D1 изменениями/deploy.
