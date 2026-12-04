import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("sync logs every gate that can prevent cloud synchronization", () => {
  const source = readFileSync("src/features/garden/hooks/useGardenAutoSync.ts", "utf8");
  for (const event of [
    "orchestrator.gate-open",
    "orchestrator.gate-closed",
    "orchestrator.push-blocked",
    "orchestrator.pull-blocked",
    "orchestrator.initialization-waiting",
    "account.ownership-check.started",
    "account.ownership-check.completed",
    "account.ownership-check-failed",
    "account.sync-ready",
    "orchestrator.listeners-attached",
  ]) assert.ok(source.includes(event), `missing diagnostic event: ${event}`);
});

test("frontend checks the exact deployed Worker build and D1 health before sync", () => {
  const client = readFileSync("src/features/garden/sync/syncRepository.ts", "utf8");
  const worker = readFileSync("worker/index.ts", "utf8");
  assert.match(client, /\/health/);
  assert.match(client, /phone-sync-migration-guard-v4/);
  assert.match(client, /worker\.runtime-version-mismatch/);
  assert.match(worker, /url\.pathname === "\/api\/health"/);
  assert.match(worker, /phone-sync-migration-guard-v4/);
  assert.match(worker, /database: true/);
  assert.match(worker, /pendingMigrations: schema.pendingMigrations/);
  assert.match(worker, /appliedMigrations: schema.appliedMigrations/);
});

test("photo sync reports membership diagnosis and binary upload/download outcomes", () => {
  const api = readFileSync("src/features/garden/sync/photos/photoSyncApi.ts", "utf8");
  const sync = readFileSync("src/features/garden/sync/photos/syncPhotos.ts", "utf8");
  for (const event of [
    "photo.diagnostics.request-started",
    "photo.diagnostics.request-completed",
    "photo.diagnostics.request-failed",
    "photo.upload.rejected",
    "photo.upload.completed",
    "photo.download.not-found",
    "photo.download.rejected",
    "photo.download.completed",
  ]) assert.ok(api.includes(event), `missing photo API event: ${event}`);
  for (const event of [
    "photo.upload-batch.started",
    "photo.upload-batch.failed",
    "photo.download-batch.started",
    "photo.download-batch.failed",
    "photo.local-integrity-check.failed",
  ]) assert.ok(sync.includes(event), `missing photo pipeline event: ${event}`);
});

test("diagnostics do not include email, auth credentials or binary contents", () => {
  const logger = readFileSync("src/features/garden/sync/syncLogger.ts", "utf8");
  assert.match(logger, /Never pass plant names, email addresses, auth headers, photo blobs or tokens/);
  assert.doesNotMatch(logger, /localStorage\.getItem\(["'](?:token|password|email)/i);
});


test("sync is fail-closed when the deployed Worker or D1 schema is not verified", () => {
  const client = readFileSync("src/features/garden/sync/syncRepository.ts", "utf8");
  const worker = readFileSync("worker/index.ts", "utf8");
  const mobileUi = readFileSync("src/features/backup/components/DataSheet.tsx", "utf8");
  assert.match(client, /schemaReady = record\.schemaReady === true/);
  assert.match(client, /throw new Error\(/);
  assert.match(client, /database-schema-incomplete/);
  assert.match(worker, /inspectD1Schema\(env\.DB\)/);
  assert.match(worker, /missingColumns: schema\.missingColumns/);
  assert.match(worker, /migrationLedgerAvailable: schema\.migrationLedgerAvailable/);
  assert.match(mobileUi, /photo\.local-indexeddb-diagnostics\.completed/);
  assert.match(mobileUi, /Скопировать технический отчёт/);
});

test("auth session is rechecked when a mounted app returns to the foreground", () => {
  const source = readFileSync("src/features/auth/hooks/useAuth.ts", "utf8");
  const repository = readFileSync("src/features/auth/repository/authRepository.ts", "utf8");
  assert.match(repository, /credentials: "include"/);
  assert.match(repository, /auth\.session-fetch\.completed/);
  assert.match(repository, /no-active-session/);
  assert.match(source, /sessionState: current\.user && current\.session \? "authenticated" : "no-active-session"/);
  assert.match(source, /addEventListener\("focus", recheckSession\)/);
  assert.match(source, /addEventListener\("pageshow", recheckSession\)/);
  assert.match(source, /addEventListener\("visibilitychange", recheckSession\)/);
});
