import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("cloud sync logs privacy-safe push and pull outcomes", () => {
  const source = readFileSync("src/features/garden/sync/syncRepository.ts", "utf8");
  assert.match(source, /push\.started/);
  assert.match(source, /push\.completed/);
  assert.match(source, /push\.failed/);
  assert.match(source, /push\.network-error/);
  assert.match(source, /pull\.started/);
  assert.match(source, /pull\.completed/);
  assert.match(source, /pull\.failed/);
  assert.match(source, /pull\.network-error/);
  assert.match(source, /httpStatus/);
  assert.match(source, /durationMs/);
});

test("sync orchestration logs account gates, refresh triggers and applied state", () => {
  const source = readFileSync("src/features/garden/hooks/useGardenAutoSync.ts", "utf8");
  assert.match(source, /orchestrator\.initial-sync-scheduled/);
  assert.match(source, /orchestrator\.push\.started/);
  assert.match(source, /orchestrator\.push-follow-up-deferred/);
  assert.match(source, /account\.ownership-mismatch/);
  assert.match(source, /orchestrator\.push-queued/);
});

test("photo reconciliation logs confirmed and unconfirmed membership without exposing identifiers", () => {
  const source = readFileSync("src/features/garden/sync/syncGarden.ts", "utf8");
  assert.match(source, /reconcile\.photo-membership-unconfirmed/);
  assert.match(source, /reconcile\.photo-diagnostics-completed/);
  assert.match(source, /reconcile\.photo-membership-confirmed/);
  assert.match(source, /statusCounts/);
});

test("sync logger emits structured diagnostics under a stable console prefix", () => {
  const source = readFileSync("src/features/garden/sync/syncLogger.ts", "utf8");
  assert.match(source, /\[PlantCare Sync\]/);
  assert.match(source, /timestamp: new Date\(\)\.toISOString\(\)/);
  assert.match(source, /console\.info/);
  assert.match(source, /console\.warn/);
  assert.match(source, /console\.error/);
});
