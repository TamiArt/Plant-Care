import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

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

test("application preserves an unclaimed or mismatched local garden when switching accounts", () => {
  const source = readFileSync("src/app/AppOverlays.tsx", "utf8");
  const logoutHandler = source.slice(
    source.indexOf("onLogout={async () =>"),
    source.indexOf("onImport={"),
  );

  const protection = logoutHandler.indexOf('garden.syncStatus !== "synced"');
  const signOut = logoutHandler.indexOf("await auth.logout()");
  const clearGarden = logoutHandler.indexOf("await garden.clearGarden()");

  assert.match(logoutHandler, /const preserveLocalData = accountMismatch \|\| accountOwnershipNeedsConfirmation/);
  assert.match(logoutHandler, /garden.syncStatus !== "synced" && !preserveLocalData/);
  assert.ok(protection > -1 && protection < signOut);
  assert.ok(signOut > -1);
  assert.ok(clearGarden > signOut);
  assert.match(logoutHandler, /if \(!preserveLocalData\) \{/);
  assert.match(logoutHandler, /await globalCareNotes\.clearLocalNotes\(\)/);
  assert.match(logoutHandler, /setTab\("home"\)/);
  assert.match(logoutHandler, /setDataSheetOpen\(false\)/);
});


test("full backup export and import include IndexedDB photo Blobs", () => {
  const source = readFileSync("src/features/backup/components/DataSheet.tsx", "utf8");
  assert.match(source, /createFullBackup/);
  assert.match(source, /getAllPlantPhotos/);
  assert.match(source, /restoreBackupPhotos/);
  assert.match(source, /Полная копия растений/);
});


test("application blocks logout until global notes are loaded and cloud-confirmed", () => {
  const source = readFileSync("src/app/AppOverlays.tsx", "utf8");
  const logoutHandler = source.slice(
    source.indexOf("onLogout={async () =>"),
    source.indexOf("onImport={"),
  );

  const readinessCheck = logoutHandler.indexOf("if (!globalCareNotes.ready)");
  const cloudConfirmation = logoutHandler.indexOf("await globalCareNotes.syncCloud()");
  const signOut = logoutHandler.indexOf("await auth.logout()");

  assert.ok(readinessCheck > -1 && readinessCheck < signOut);
  assert.ok(cloudConfirmation > readinessCheck && cloudConfirmation < signOut);
  assert.match(logoutHandler, /if \(!notesConfirmed\)/);
  assert.match(logoutHandler, /if \(!notesCleared\)/);
});

test("legacy global notes count as local data requiring account ownership confirmation", () => {
  const source = readFileSync("src/features/garden/hooks/useGardenAutoSync.ts", "utf8");
  assert.match(source, /getMetaValue<unknown>\("garden:globalCareNotes"\)/);
  assert.match(source, /localPlants\.length > 0 \|\| localPhotos\.length > 0 \|\| legacyGlobalNoteCount > 0/);
  assert.match(source, /legacyGlobalNoteCount,/);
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


test("failed authentication logout never reaches local garden or photo cleanup", () => {
  const source = readFileSync("src/app/AppOverlays.tsx", "utf8");
  const logoutHandler = source.slice(
    source.indexOf("onLogout={async () =>"),
    source.indexOf("onImport={"),
  );

  const authLogout = logoutHandler.indexOf("await auth.logout()");
  const authFailureReturn = logoutHandler.indexOf("if (!logoutResult.ok) return logoutResult");
  const gardenClear = logoutHandler.indexOf("await garden.clearGarden()");
  const notesClear = logoutHandler.indexOf("await globalCareNotes.clearLocalNotes()");

  assert.ok(authLogout > -1);
  assert.ok(authFailureReturn > authLogout && authFailureReturn < gardenClear);
  assert.ok(gardenClear > authFailureReturn);
  assert.ok(notesClear > gardenClear);
});
