import assert from "node:assert/strict";
import test from "node:test";
import {
  findD1TriggerIssues,
  findDuplicateMigrationVersions,
  findLikelyD1Migrations,
  findMigrationLedgerConflicts,
  findMissingD1Columns,
  isD1SchemaReady,
  findMissingD1Tables,
  findMissingAuthD1Tables,\n  findMissingAuthD1Columns,\n  REQUIRED_AUTH_D1_COLUMNS,
  findPendingD1Migrations,
  normalizeMigrationName,
  REQUIRED_D1_COLUMNS,
  shouldBlockMigrationExecution,
} from "../worker/schemaHealth.ts";

test("accepts a schema containing every column used by sync and photo APIs", () => {
  const actual = Object.fromEntries(
    Object.entries(REQUIRED_D1_COLUMNS).map(([table, columns]) => [table, [...columns]]),
  );
  assert.deepEqual(findMissingD1Columns(actual), []);
});

test("reports missing photo tombstone and binary metadata migrations precisely", () => {
  const actual = Object.fromEntries(
    Object.entries(REQUIRED_D1_COLUMNS).map(([table, columns]) => [
      table,
      columns.filter(column => !(
        (table === "plants" && ["deleted_photo_ids", "deleted_at"].includes(column)) ||
        (table === "plant_photos" && ["deleted_at"].includes(column))
      )),
    ]),
  );
  assert.deepEqual(findMissingD1Columns(actual), [
    "plants.deleted_photo_ids",
    "plants.deleted_at",
    "plant_photos.deleted_at",
  ]);
});

test("reports missing tables as missing required columns without exposing row data", () => {
  assert.ok(findMissingD1Columns({}).includes("plants.photo_ids"));
  assert.ok(findMissingD1Columns({}).includes("plant_photos.photo_blob"));
});


test("requires the tombstone trigger and rejects legacy hard-delete triggers", () => {
  assert.deepEqual(findD1TriggerIssues(["mark_removed_plant_photos"]), {
    missingTriggers: [],
    unsafeTriggers: [],
  });
  assert.deepEqual(findD1TriggerIssues(["cleanup_removed_plant_photos"]), {
    missingTriggers: ["mark_removed_plant_photos"],
    unsafeTriggers: ["cleanup_removed_plant_photos"],
  });
});


test("garden database validation does not require Better Auth tables", () => {
  assert.deepEqual(findMissingD1Tables(["user", "session"]), [
    "app_users", "plants", "plant_photos", "global_care_notes",
  ]);
  assert.deepEqual(findMissingD1Tables(["app_users", "plants", "plant_photos", "global_care_notes"]), []);
});

test("Better Auth schema is checked independently in the auth database", () => {
  assert.deepEqual(findMissingAuthD1Tables(["user", "session"]), [
    "account", "verification",
  ]);
  assert.deepEqual(findMissingAuthD1Tables([
    "user", "session", "account", "verification",
  ]), []);
});

test("Better Auth auth database requires the columns used by login, sessions, and accounts", () => {
  const complete = Object.fromEntries(
    Object.entries(REQUIRED_AUTH_D1_COLUMNS).map(([table, columns]) => [table, [...columns]]),
  );
  assert.deepEqual(findMissingAuthD1Columns(complete), []);
  const incomplete = {
    ...complete,
    session: complete.session.filter(column => column !== "token"),
    account: complete.account.filter(column => column !== "password"),
  };
  assert.deepEqual(findMissingAuthD1Columns(incomplete), ["session.token", "account.password"]);
});


test("maps missing production schema elements to the existing migration files", () => {
  assert.deepEqual(findLikelyD1Migrations(
    ["plants.photo_ids", "plants.deleted_photo_ids", "plants.misting_enabled", "plants.supplemental_light", "plant_photos.deleted_at"],
    ["mark_removed_plant_photos"],
    ["cleanup_replaced_plant_photo"],
  ), [
    "0003_photo_gallery.sql",
    "0004_care_preferences.sql",
    "0004_photo_deletion_tombstones.sql",
    "0005_preserve_deleted_photo_tombstones.sql",
    "0006_photo_deletion_timestamp.sql",
  ]);
});

test("maps a missing global notes table to its additive migration", () => {
  assert.deepEqual(findLikelyD1Migrations(["global_care_notes"], [], []), [
    "0007_global_care_notes.sql",
  ]);
});

test("reads migration names with or without the SQL extension", () => {
  assert.equal(normalizeMigrationName("0003_photo_gallery"), "0003_photo_gallery.sql");
  assert.deepEqual(findPendingD1Migrations([
    "0001_initial",
    "0002_photo_blob.sql",
    "0003_photo_gallery.sql",
  ]), [
    "0004_care_preferences.sql",
    "0004_photo_deletion_tombstones.sql",
    "0005_preserve_deleted_photo_tombstones.sql",
    "0006_photo_deletion_timestamp.sql",
    "0007_global_care_notes.sql",
  ]);
});

test("reports duplicate numeric migration prefixes without treating them as a hard blocker", () => {
  assert.deepEqual(findDuplicateMigrationVersions([
    "0001_initial.sql",
    "0004_care_preferences.sql",
    "0004_photo_deletion_tombstones.sql",
  ]), ["0004: 0004_care_preferences.sql, 0004_photo_deletion_tombstones.sql"]);
  assert.equal(shouldBlockMigrationExecution([
    "0004_care_preferences.sql",
    "0004_photo_deletion_tombstones.sql",
  ], []), false);
});


test("detects when migration 0002 artifacts exist but the D1 ledger says it is pending", () => {
  assert.deepEqual(findMigrationLedgerConflicts(
    ["0001_initial.sql"],
    ["id", "user_id", "plant_id", "photo_blob", "mime_type", "width", "height", "byte_size", "created_at", "updated_at"],
    ["cleanup_replaced_plant_photo"],
  ), [
    "Обнаружены признаки выполнения 0002_photo_blob.sql: plant_photos.photo_blob и trigger cleanup_replaced_plant_photo существуют, но d1_migrations не отмечает 0002_photo_blob.sql применённой. Журнал и фактическая схема расходятся. Повторный запуск 0002 удалит и пересоздаст plant_photos; не запускайте Wrangler migrations apply и не выполняйте SQL этой миграции.",
  ]);
});

test("does not infer an out-of-ledger migration when its schema signature is incomplete", () => {
  assert.deepEqual(findMigrationLedgerConflicts(
    ["0001_initial.sql"],
    ["id", "user_id", "plant_id", "storage_key"],
    [],
  ), []);
});

test("does not mistake a hybrid legacy/photo-blob table for a completed 0002 migration", () => {
  assert.deepEqual(findMigrationLedgerConflicts(
    ["0001_initial.sql"],
    ["id", "user_id", "plant_id", "photo_blob", "mime_type", "width", "height", "byte_size", "created_at", "updated_at", "deleted_at"],
    ["cleanup_replaced_plant_photo"],
  ), []);
});

test("does not flag migration 0002 when the ledger records it as applied", () => {
  assert.deepEqual(findMigrationLedgerConflicts(
    ["0001_initial.sql", "0002_photo_blob.sql"],
    ["id", "user_id", "plant_id", "photo_blob"],
    ["cleanup_replaced_plant_photo"],
  ), []);
});


test("blocks migration execution for pending destructive 0002 or a detected ledger conflict", () => {
  assert.equal(shouldBlockMigrationExecution(["0002_photo_blob.sql"], []), true);
  assert.equal(shouldBlockMigrationExecution([], ["schema and ledger diverged"]), true);
  assert.equal(shouldBlockMigrationExecution(["0003_photo_gallery.sql"], []), false);
});


test("blocks migration execution when the migration ledger cannot be read", () => {
  assert.equal(shouldBlockMigrationExecution([], [], false), true);
  assert.equal(shouldBlockMigrationExecution([], [], true), false);
});


test("schema readiness requires complete physical schema and a fully applied migration ledger", () => {
  const base = {
    missingTables: [],
    missingColumns: [],
    missingTriggers: [],
    unsafeTriggers: [],
    migrationLedgerAvailable: true,
    pendingMigrations: [],
    migrationLedgerConflicts: [],
  };
  assert.equal(isD1SchemaReady(base), true);
  assert.equal(isD1SchemaReady({ ...base, migrationLedgerAvailable: false }), false);
  assert.equal(isD1SchemaReady({ ...base, pendingMigrations: ["0007_global_care_notes.sql"] }), false);
  assert.equal(isD1SchemaReady({ ...base, migrationLedgerConflicts: ["ledger mismatch"] }), false);
  assert.equal(isD1SchemaReady({ ...base, missingColumns: ["plants.photo_ids"] }), false);
  assert.equal(isD1SchemaReady({ ...base, unsafeTriggers: ["cleanup_removed_plant_photos"] }), false);
});
