import assert from "node:assert/strict";
import test from "node:test";
import { getAuthDatabase } from "../worker/auth.ts";

test("Better Auth uses AUTH_DB when the dedicated binding is configured", () => {
  const authDb = {} as D1Database;
  const gardenDb = {} as D1Database;
  assert.equal(getAuthDatabase({ AUTH_DB: authDb, DB: gardenDb }), authDb);
});

test("Better Auth keeps legacy DB fallback for deployments without AUTH_DB", () => {
  const gardenDb = {} as D1Database;
  assert.equal(getAuthDatabase({ DB: gardenDb }), gardenDb);
});
