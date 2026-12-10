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
