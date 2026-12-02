import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("cloud sync is triggered by successful local mutations, not polling", () => {
  const source = readFileSync(
    "src/features/garden/hooks/useGardenAutoSync.ts",
    "utf8",
  );

  assert.match(source, /localChangeVersion/);
  assert.match(source, /previousChangeVersionRef.current === localChangeVersion/);
  assert.match(source, /void runSync()/);
  assert.doesNotMatch(source, /window.setInterval/);
  assert.doesNotMatch(source, /setTimeout/);
});

test("cloud sync does not run on focus, visibility, or network restoration", () => {
  const source = readFileSync(
    "src/features/garden/hooks/useGardenAutoSync.ts",
    "utf8",
  );

  assert.doesNotMatch(source, /addEventListener\(["']focus/);
  assert.doesNotMatch(source, /visibilitychange/);
  assert.doesNotMatch(source, /addEventListener\(["']online/);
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
