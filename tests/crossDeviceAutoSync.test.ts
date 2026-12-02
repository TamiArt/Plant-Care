import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("cross-device changes refresh when the app regains focus or visibility", () => {
  const source = readFileSync(
    "src/features/garden/hooks/useGardenAutoSync.ts",
    "utf8",
  );

  assert.match(source, /addEventListener\("focus"/);
  assert.match(source, /addEventListener\("visibilitychange"/);
  assert.match(source, /runRefresh\(\)/);
  assert.match(source, /refreshFromCloud/);
});

test("visible sessions periodically pull cloud changes and reconnect pushes local edits", () => {
  const source = readFileSync(
    "src/features/garden/hooks/useGardenAutoSync.ts",
    "utf8",
  );

  assert.match(source, /setInterval\(refreshIfDue, 60_000\)/);
  assert.match(source, /addEventListener\("online", handleOnline\)/);
  assert.match(source, /void runSync\(\)/);
  assert.match(source, /removeEventListener\("focus"/);
  assert.match(source, /clearInterval\(intervalId\)/);
});

test("cloud refresh is throttled and skipped while the document is hidden", () => {
  const source = readFileSync(
    "src/features/garden/hooks/useGardenAutoSync.ts",
    "utf8",
  );

  assert.match(source, /document\.visibilityState !== "visible"/);
  assert.match(source, /now - lastRefreshAttemptAtRef\.current < 15_000/);
});


test("a failed local push is retried on focus but not on the background timer", () => {
  const source = readFileSync(
    "src/features/garden/hooks/useGardenAutoSync.ts",
    "utf8",
  );

  assert.match(source, /needsPushRef\.current = !result\.ok/);
  assert.match(source, /const refreshIfDue = \(retryPendingPush = false\)/);
  assert.match(source, /if \(needsPushRef\.current\)[\s\S]*?if \(retryPendingPush\) void runSync\(\)/);
  assert.match(source, /const handleFocus = \(\) => refreshIfDue\(true\)/);
  assert.match(source, /setInterval\(refreshIfDue, 60_000\)/);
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
  assert.match(source, /while \(pendingRef\.current && canSync\)/);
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
