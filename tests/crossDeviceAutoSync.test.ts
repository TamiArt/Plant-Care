import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("cloud sync runs on app initialization and after local changes, without focus polling", () => {
  const source = readFileSync(
    "src/features/garden/hooks/useGardenAutoSync.ts",
    "utf8",
  );

  assert.match(source, /initialSyncStartedForUserRef\.current = userId/);
  assert.match(source, /previousChangeVersionRef\.current = localChangeVersion/);
  assert.match(source, /void runSync\(\)/);
  assert.doesNotMatch(source, /addEventListener\("focus"/);
  assert.doesNotMatch(source, /addEventListener\("visibilitychange"/);
  assert.doesNotMatch(source, /setInterval\(/);
  assert.doesNotMatch(source, /addEventListener\("online"/);
  assert.match(source, /window\.setTimeout/);
  assert.match(source, /window\.clearTimeout/);
  assert.match(source, /}, 1_000\)/);
});

test("a sync run has a strict follow-up pass limit and does not retry failures automatically", () => {
  const source = readFileSync(
    "src/features/garden/hooks/useGardenAutoSync.ts",
    "utf8",
  );

  assert.match(source, /const maxPassesPerRun = 2/);
  assert.match(source, /result\.ok && pendingRef\.current && canSync && pass < maxPassesPerRun/);
  assert.match(source, /orchestrator\.push-follow-up-deferred/);
  assert.doesNotMatch(source, /setInterval\(/);
});

test("settings retain an explicit manual sync action", () => {
  const app = readFileSync("src/app/App.tsx", "utf8");
  const card = readFileSync("src/features/backup/components/SyncStatusCard.tsx", "utf8");

  assert.match(app, /syncNow=\{syncNow\}/);
  assert.match(card, /onClick=\{onSync\}/);
  assert.match(card, /Синхронизировать/);
  assert.match(card, /изменения с другого устройства загрузятся при следующем открытии приложения/);
});

test("global care notes do not sync again on focus or network reconnect", () => {
  const source = readFileSync("src/app/components/GlobalNotesScreen.tsx", "utf8");

  assert.doesNotMatch(source, /addEventListener\("focus"/);
  assert.doesNotMatch(source, /addEventListener\("online"/);
  assert.match(source, /requestCloudNotes\("POST", normalized\)/);
  assert.match(source, /requestCloudNotes\("GET"\)/);
});

test("manual settings sync includes garden and account-scoped global notes", () => {
  const source = readFileSync("src/app/AppOverlays.tsx", "utf8");

  assert.match(source, /syncNow\(\)/);
  assert.match(source, /globalCareNotes\.syncCloud\(\)/);
  assert.match(source, /Promise\.all\(/);
  assert.match(source, /syncStatus=\{globalCareNotes\.error && garden\.syncStatus !== "syncing" \? "error" : garden\.syncStatus\}/);
});

test("local garden ownership is verified before syncing to an account", () => {
  const source = readFileSync(
    "src/features/garden/hooks/useGardenAutoSync.ts",
    "utf8",
  );

  assert.match(source, /ACCOUNT_OWNER_META_KEY/);
  assert.match(source, /owner !== userId/);
  assert.match(source, /verifiedAccountOwnerUserRef.current === userId/);
  assert.doesNotMatch(source, /localChangeVersion,\n    userId,\n  \]\);/);
  assert.match(source, /setMetaValue\(ACCOUNT_OWNER_META_KEY, userId\)/);
  assert.match(source, /setAccountMismatch\(true\)/);
  assert.match(source, /!accountMismatch/);
});

test("initial authenticated readiness starts exactly one cloud reconciliation per user", () => {
  const source = readFileSync(
    "src/features/garden/hooks/useGardenAutoSync.ts",
    "utf8",
  );

  assert.ok(source.includes("setReadyUserId(userId)"));
  assert.ok(source.includes("initialSyncStartedForUserRef.current === userId"));
  assert.ok(source.includes("initialSyncStartedForUserRef.current = userId"));
  assert.ok(source.includes("readyUserId !== userId"));
  assert.ok(source.includes("void runSync()"));
});
test("overlapping sync triggers are coalesced instead of polling", () => {
  const source = readFileSync(
    "src/features/garden/hooks/useGardenAutoSync.ts",
    "utf8",
  );

  assert.match(source, /if \(runningRef\.current\)/);
  assert.match(source, /pendingRef\.current = true/);
  assert.match(source, /pass < maxPassesPerRun/);
});

test("watering does not bypass the event-driven sync policy", () => {
  const source = readFileSync("src/app/App.tsx", "utf8");
  const handleWater = source.slice(
    source.indexOf("const handleWater"),
    source.indexOf("const sharedScreenProps"),
  );

  assert.match(handleWater, /garden.waterPlant/);
  assert.doesNotMatch(handleWater, /syncNow\(\)/);
});
