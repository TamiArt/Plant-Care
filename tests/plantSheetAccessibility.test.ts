import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("plant detail sheet exposes dialog semantics and keyboard focus management", () => {
  const source = readFileSync(
    "src/features/garden/components/UserPlantSheet.tsx",
    "utf8",
  );

  assert.match(source, /role="dialog"/);
  assert.match(source, /aria-modal="true"/);
  assert.match(source, /event\.key === "Escape"/);
  assert.match(source, /event\.key !== "Tab"/);
  assert.match(source, /first\.focus\(\)/);
  assert.match(source, /last\.focus\(\)/);
  assert.match(source, /previousFocus\?\.focus\(\)/);
});
