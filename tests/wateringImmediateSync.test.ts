import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("watering uses the event-driven sync path after a successful local save", () => {
  const appSource = readFileSync("src/app/App.tsx", "utf8");
  const gardenSource = readFileSync(
    "src/features/garden/hooks/useGarden.ts",
    "utf8",
  );
  const autoSyncSource = readFileSync(
    "src/features/garden/hooks/useGardenAutoSync.ts",
    "utf8",
  );

  const start = appSource.indexOf("const handleWater = useCallback(");
  const end = appSource.indexOf("const sharedScreenProps", start);
  assert.notEqual(start, -1, "handleWater callback should exist");
  assert.notEqual(end, -1, "handleWater callback should end before shared screen props");

  const handler = appSource.slice(start, end);
  assert.match(handler, /await garden\.waterPlant\(plantId\)/);
  assert.doesNotMatch(handler, /syncNow\(\)/);

  // The local mutation version is advanced only after the persistence
  // operation resolves successfully; failed saves do not trigger cloud sync.
  const executeStart = gardenSource.indexOf("const execute =");
  const executeEnd = gardenSource.indexOf("const plantActions", executeStart);
  assert.notEqual(executeStart, -1, "garden execute wrapper should exist");
  assert.notEqual(executeEnd, -1, "garden execute wrapper should end before plant actions");
  const execute = gardenSource.slice(executeStart, executeEnd);
  assert.ok(
    execute.indexOf("await operation()") < execute.indexOf("setLocalChangeVersion"),
    "local change version must advance only after the save operation succeeds",
  );
  assert.match(execute, /if \(markAsLocalChange\)/);
  assert.match(execute, /setLocalChangeVersion\(version => version \+ 1\)/);

  // The auto-sync hook observes that version change and starts one sync pass.
  assert.match(autoSyncSource, /previousChangeVersionRef\.current === localChangeVersion/);
  assert.match(autoSyncSource, /previousChangeVersionRef\.current = localChangeVersion/);
  assert.match(autoSyncSource, /void runSync\(\)/);
});

test("watering from the plant list and detail sheet uses the same local mutation handler", () => {
  const appSource = readFileSync("src/app/App.tsx", "utf8");
  const overlaysSource = readFileSync("src/app/AppOverlays.tsx", "utf8");
  const mainContentSource = readFileSync("src/app/AppMainContent.tsx", "utf8");

  assert.match(mainContentSource, /onWater:\s*\(plant: UserPlant\) =>\s*handleWater\(plant\.id\)/);
  // Allow formatting whitespace/newlines between the callback and JSX closing brace.
  assert.match(overlaysSource, /onWater=\{\(\) =>\s*handleWater\(liveDetail\.id\)\s*\}/);
  assert.match(appSource, /const handleWater = useCallback\(/);
});
