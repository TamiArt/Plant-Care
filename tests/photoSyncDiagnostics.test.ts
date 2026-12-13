import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { analyzePhotoSyncState, analyzeRequestedPhotoReferences } from "../worker/photos/photoDiagnostics.ts";

test("reports referenced photos with no metadata row without exposing blob data", () => {
  const result = analyzePhotoSyncState([
    {
      id: "plant-1",
      photo_id: "photo-missing",
      photo_ids: '["photo-missing"]',
      deleted_photo_ids: "[]",
      deleted_at: null,
    },
  ], []);

  assert.deepEqual(result, {
    checkedReferences: 1,
    confirmedReferences: 0,
    issues: [{
      plantId: "plant-1",
      photoId: "photo-missing",
      status: "missing_photo_row",
    }],
  });
});

test("recognizes valid, deleted, and wrongly linked photo rows", () => {
  const result = analyzePhotoSyncState([
    {
      id: "plant-1",
      photo_id: null,
      photo_ids: '["valid","deleted","wrong"]',
      deleted_photo_ids: "[]",
      deleted_at: null,
    },
  ], [
    { id: "valid", plant_id: "plant-1", deleted_at: null, byte_size: 10, blob_size: 10 },
    { id: "deleted", plant_id: "plant-1", deleted_at: "2026-01-01", byte_size: 10, blob_size: 10 },
    { id: "wrong", plant_id: "plant-2", deleted_at: null, byte_size: 10, blob_size: 10 },
  ]);

  assert.equal(result.checkedReferences, 3);
  assert.equal(result.confirmedReferences, 1);
  assert.deepEqual(result.issues.map(issue => issue.status).sort(), [
    "deleted_photo_row",
    "wrong_plant",
  ]);
});

test("ignores tombstoned references and soft-deleted plants", () => {
  const result = analyzePhotoSyncState([
    {
      id: "plant-active",
      photo_id: "deleted-id",
      photo_ids: '["active-id","deleted-id"]',
      deleted_photo_ids: '["deleted-id"]',
      deleted_at: null,
    },
    {
      id: "plant-deleted",
      photo_id: "old-photo",
      photo_ids: '["old-photo"]',
      deleted_photo_ids: "[]",
      deleted_at: "2026-01-01",
    },
  ], [
    { id: "active-id", plant_id: "plant-active", deleted_at: null, byte_size: 10, blob_size: 10 },
  ]);

  assert.deepEqual(result, {
    checkedReferences: 1,
    confirmedReferences: 1,
    issues: [],
  });
});

test("detects a missing or truncated binary payload without reading the blob", () => {
  const result = analyzePhotoSyncState([
    {
      id: "plant-1",
      photo_id: "photo-empty",
      photo_ids: '["photo-empty"]',
      deleted_photo_ids: "[]",
      deleted_at: null,
    },
  ], [
    { id: "photo-empty", plant_id: "plant-1", deleted_at: null, byte_size: 10, blob_size: 0 },
  ]);

  assert.equal(result.confirmedReferences, 0);
  assert.deepEqual(result.issues, [{
    plantId: "plant-1",
    photoId: "photo-empty",
    status: "missing_photo_blob",
  }]);
});

test("flags duplicate active references across plants", () => {
  const result = analyzePhotoSyncState([
    { id: "plant-1", photo_id: null, photo_ids: '["shared"]', deleted_photo_ids: "[]", deleted_at: null },
    { id: "plant-2", photo_id: null, photo_ids: '["shared"]', deleted_photo_ids: "[]", deleted_at: null },
  ], [
    { id: "shared", plant_id: "plant-1", deleted_at: null, byte_size: 10, blob_size: 10 },
  ]);

  assert.equal(result.issues.length, 2);
  assert.ok(result.issues.every(issue => issue.status === "duplicate_reference"));
});

test("production health endpoint exposes a build marker for deployment verification", () => {
  const source = readFileSync("worker/index.ts", "utf8");

  assert.match(source, /const WORKER_BUILD = "manual-sync-rate-limit-primary-photo-v1"/);
  assert.match(source, /workerBuild: WORKER_BUILD/);
});


test("cloud photo diagnostics can inspect the partial schema while sync remains guarded", () => {
  const source = readFileSync("worker/photos/photoDiagnostics.ts", "utf8");
  assert.match(source, /photoIdsExpression/);
  assert.match(source, /deletedPhotoIdsExpression/);
  assert.match(source, /cloudDiagnosticsAvailable/);
  assert.match(source, /schemaReady: schema\.ready/);
  assert.doesNotMatch(source, /if \(!schema\.ready\)\s*\{\s*return Response\.json/);
});

test("0002 ledger reconciliation is guarded and never reruns destructive DDL", () => {
  const sql = readFileSync("worker/maintenance/reconcile_0002_migration_ledger.sql", "utf8");
  assert.match(sql, /INSERT INTO d1_migrations \(name\)/);
  assert.match(sql, /photo_blob/);
  assert.match(sql, /cleanup_replaced_plant_photo/);
  assert.match(sql, /idx_plant_photos_user_id/);
  assert.match(sql, /idx_plant_photos_plant_id/);
  assert.match(sql, /SELECT COUNT\(\*\) FROM pragma_table_info\('plant_photos'\)/);
  assert.match(sql, /name IN \('storage_key', 'deleted_at'\)/);
  assert.doesNotMatch(sql, /^\s*(DROP TABLE|CREATE TABLE|DELETE FROM plant_photos)\b/im);
});


test("does not report a missing gallery reference when plants.photo_ids is unavailable", () => {
  const result = analyzeRequestedPhotoReferences(
    [{ plantId: "plant-1", photoId: "gallery-photo" }],
    [{ id: "plant-1", photo_id: "legacy-photo", photo_ids: '["legacy-photo"]', deleted_photo_ids: "[]", deleted_at: null }],
    [{ id: "gallery-photo", plant_id: "plant-1", deleted_at: null, byte_size: 10, blob_size: 10 }],
    { photoIdsAvailable: false, deletedPhotoIdsAvailable: true },
  );
  assert.equal(result.requestedConfirmedReferences, 0);
  assert.deepEqual(result.requestedIssues, [{ plantId: "plant-1", photoId: "gallery-photo", status: "reference_check_limited" }]);
});

test("does not confirm a photo when its deletion state cannot be checked", () => {
  const result = analyzeRequestedPhotoReferences(
    [{ plantId: "plant-1", photoId: "photo-1" }],
    [{ id: "plant-1", photo_id: null, photo_ids: '["photo-1"]', deleted_photo_ids: "[]", deleted_at: null }],
    [{ id: "photo-1", plant_id: "plant-1", deleted_at: null, byte_size: 10, blob_size: 10 }],
    { photoIdsAvailable: true, deletedPhotoIdsAvailable: false },
  );
  assert.equal(result.requestedConfirmedReferences, 0);
  assert.deepEqual(result.requestedIssues, [{ plantId: "plant-1", photoId: "photo-1", status: "deletion_state_unavailable" }]);
});
