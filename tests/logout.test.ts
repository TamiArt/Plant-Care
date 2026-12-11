import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { performSafeLogout, type SafeLogoutDependencies } from "../src/app/safeLogout.ts";

function makeDependencies(
  overrides: Partial<SafeLogoutDependencies> = {},
  calls: string[] = [],
): SafeLogoutDependencies {
  return {
    gardenSyncStatus: "synced",
    preserveLocalData: false,
    globalNotesReady: true,
    syncGlobalNotes: async () => { calls.push("sync-notes"); return true; },
    logout: async () => { calls.push("logout"); return { ok: true }; },
    clearGarden: async () => { calls.push("clear-garden"); return { ok: true }; },
    clearGlobalNotes: async () => { calls.push("clear-notes"); return true; },
    ...overrides,
  };
}

test("logout clears every local garden store without deleting cloud data", () => {
  const repository = readFileSync(
    "src/features/garden/repository/gardenRepository.ts",
    "utf8",
  );
  const clearLocalGarden = repository.slice(
    repository.indexOf("export async function clearLocalGarden"),
    repository.indexOf("export async function getMetaValue"),
  );

  assert.match(clearLocalGarden, /"plants"/);
  assert.match(clearLocalGarden, /"photos"/);
  assert.match(clearLocalGarden, /"meta"/);
  assert.doesNotMatch(clearLocalGarden, /fetch|\/api\/|syncGarden/);
});

test("garden sync failure blocks logout and preserves all local stores", async () => {
  const calls: string[] = [];
  const result = await performSafeLogout(makeDependencies({
    gardenSyncStatus: "error",
  }, calls));

  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /Синхронизация сада не подтверждена/);
  assert.deepEqual(calls, []);
});

test("slow global-notes loading blocks logout before any destructive action", async () => {
  const calls: string[] = [];
  const result = await performSafeLogout(makeDependencies({
    globalNotesReady: false,
  }, calls));

  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /заметки ещё загружаются/);
  assert.deepEqual(calls, []);
});

test("failed global-notes cloud acknowledgement blocks logout and local cleanup", async () => {
  const calls: string[] = [];
  const result = await performSafeLogout(makeDependencies({
    syncGlobalNotes: async () => { calls.push("sync-notes"); return false; },
  }, calls));

  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /Общие заметки не подтверждены облаком/);
  assert.deepEqual(calls, ["sync-notes"]);
});

test("rejected global-notes sync also blocks logout and preserves local data", async () => {
  const calls: string[] = [];
  const result = await performSafeLogout(makeDependencies({
    syncGlobalNotes: async () => { calls.push("sync-notes"); throw new Error("offline"); },
  }, calls));

  assert.equal(result.ok, false);
  assert.deepEqual(calls, ["sync-notes"]);
});

test("failed authentication logout never reaches local garden or photo cleanup", async () => {
  const calls: string[] = [];
  const result = await performSafeLogout(makeDependencies({
    logout: async () => { calls.push("logout"); return { ok: false, error: "auth failed" }; },
  }, calls));

  assert.deepEqual(result, { ok: false, error: "auth failed" });
  assert.deepEqual(calls, ["sync-notes", "logout"]);
});

test("account mismatch or unclaimed ownership signs out without clearing local plants, photos or notes", async () => {
  const calls: string[] = [];
  const result = await performSafeLogout(makeDependencies({
    gardenSyncStatus: "error",
    preserveLocalData: true,
    globalNotesReady: false,
  }, calls));

  assert.deepEqual(result, { ok: true });
  assert.deepEqual(calls, ["logout"]);
});

test("normal logout performs sync, authentication logout and local cleanup in order", async () => {
  const calls: string[] = [];
  const result = await performSafeLogout(makeDependencies({}, calls));

  assert.deepEqual(result, { ok: true });
  assert.deepEqual(calls, ["sync-notes", "logout", "clear-garden", "clear-notes"]);
});

test("garden cleanup failure is reported and does not continue to note cleanup", async () => {
  const calls: string[] = [];
  const result = await performSafeLogout(makeDependencies({
    clearGarden: async () => { calls.push("clear-garden"); return { ok: false }; },
  }, calls));

  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /локальные данные не удалось очистить/);
  assert.deepEqual(calls, ["sync-notes", "logout", "clear-garden"]);
});

test("global-note cleanup failure is reported instead of silently claiming logout completion", async () => {
  const calls: string[] = [];
  const result = await performSafeLogout(makeDependencies({
    clearGlobalNotes: async () => { calls.push("clear-notes"); return false; },
  }, calls));

  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /локальные общие заметки не удалось очистить/);
  assert.deepEqual(calls, ["sync-notes", "logout", "clear-garden", "clear-notes"]);
});

test("AppOverlays delegates logout to the tested safety flow", () => {
  const source = readFileSync("src/app/AppOverlays.tsx", "utf8");
  assert.match(source, /import \{ performSafeLogout \} from "\.\/safeLogout"/);
  assert.match(source, /performSafeLogout\(\{/);
  assert.match(source, /preserveLocalData: accountMismatch \|\| accountOwnershipNeedsConfirmation/);
  assert.match(source, /clearGarden: garden\.clearGarden/);
  assert.match(source, /clearGlobalNotes: globalCareNotes\.clearLocalNotes/);
});

test("full backup export and import include IndexedDB photo Blobs", () => {
  const source = readFileSync("src/features/backup/components/DataSheet.tsx", "utf8");
  assert.match(source, /createFullBackup/);
  assert.match(source, /getAllPlantPhotos/);
  assert.match(source, /restoreBackupPhotos/);
  assert.match(source, /Полная копия растений/);
});

test("full backup export is blocked until account-scoped global notes finish loading", () => {
  const source = readFileSync("src/features/backup/components/DataSheet.tsx", "utf8");
  const handler = source.slice(
    source.indexOf("const handleExportBackup"),
    source.indexOf("const handleFile"),
  );
  assert.match(handler, /if \(!globalNotesReady\)/);
  assert.match(source, /disabled=\{exportLoading \|\| !globalNotesReady\}/);
});

test("backup import is blocked until local global notes have finished loading", () => {
  const source = readFileSync("src/features/backup/components/DataSheet.tsx", "utf8");
  assert.match(source, /const backup = result\.backup;\s+if \(!globalNotesReady\)/);
  assert.match(source, /Импорт временно заблокирован/);
});
