import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("cloud sync is triggered by successful local mutations, not polling", () => {
  const source = readFileSync(
    "src/features/garden/hooks/useGardenAutoSync.ts",
    "utf8",
  );

  assert.match(source, /localChangeVersion/);
  assert.match(source, /previousChangeVersionRef.current !== localChangeVersion/);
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

test("initial authenticated readiness does not automatically start a cloud sync", () => {
  const source = readFileSync(
    "src/features/garden/hooks/useGardenAutoSync.ts",
    "utf8",
  );

  const initialization = source.slice(
    source.indexOf("initializedUserRef.current = userId;"),
    source.indexOf("return () => {", source.indexOf("initializedUserRef.current = userId;")),
  );

  assert.match(initialization, /setInitialSyncReady(true)/);
  assert.doesNotMatch(initialization, /runSync()/);
});

test("a sync failure is not retried unless another local mutation arrives", () => {
  const source = readFileSync(
    "src/features/garden/hooks/useGardenAutoSync.ts",
    "utf8",
  );

  assert.match(source, /pendingRef.current = true/);
  assert.match(source, /while \(pendingRef\.current && canSync\)/);
  assert.doesNotMatch(source, /catch[\s\S]*?runSync\(\)/);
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
