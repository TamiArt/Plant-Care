import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("garden history actions bind mutatePlant before using it in hook dependencies", () => {
  const source = readFileSync("src/features/garden/hooks/useGarden.ts", "utf8");
  const binding = source.indexOf("const { mutatePlant } = plantActions;");
  const historyAction = source.indexOf("const addHistoryEntry =");
  const dependency = source.indexOf("[mutatePlant]", historyAction);

  assert.notEqual(binding, -1, "mutatePlant must be bound from plantActions");
  assert.notEqual(historyAction, -1, "history action callback must exist");
  assert.notEqual(dependency, -1, "history callback must track mutatePlant");
  assert.ok(binding < historyAction, "mutatePlant must be in scope before the callback is declared");
});
