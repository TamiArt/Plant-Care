import assert from "node:assert/strict";
import test from "node:test";
import { findD1TriggerIssues, findMissingD1Columns, findMissingD1Tables, REQUIRED_D1_COLUMNS } from "../worker/schemaHealth.ts";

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


test("detects missing Better Auth tables without reading account records", () => {
  assert.deepEqual(findMissingD1Tables(["user", "session"]), ["account", "verification"]);
  assert.deepEqual(findMissingD1Tables(["user", "session", "account", "verification"]), []);
});
