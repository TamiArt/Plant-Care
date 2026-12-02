import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { getSeasonLabel } from "../src/features/care/index.ts";

test("App imports the season label helper it calls during render", () => {
  const appSource = readFileSync("src/app/App.tsx", "utf8");
  assert.match(
    appSource,
    /import\s*\{\s*getSeasonLabel\s*\}\s*from\s*["']\.\.\/features\/care["']/,
    "App must import getSeasonLabel from the care feature barrel",
  );
  assert.match(appSource, /getSeasonLabel\s*\(/, "App must use the imported season label helper");
  assert.equal(getSeasonLabel(12), "Зима ❄️");
});
