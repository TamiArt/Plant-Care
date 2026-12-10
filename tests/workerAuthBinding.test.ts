import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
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


test("Wrangler binds the existing auth database and new garden database separately", () => {
  const config = readFileSync("worker/wrangler.toml", "utf8");
  assert.match(config, /binding = "AUTH_DB"\\s+database_name = "plantcare-db"\\s+database_id = "55937f6a-40ff-4cc9-bb5d-1ae53031e289"/);
  assert.match(config, /binding = "DB"\\s+database_name = "plantcare-garden-data"\\s+database_id = "4b4c5813-7736-4924-98fa-965912eb6319"/);
});
