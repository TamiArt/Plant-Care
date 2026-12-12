import assert from "node:assert/strict";
import test from "node:test";

import { getPlantsFromCloud } from "../src/features/garden/sync/syncRepository.ts";

function workerHealthResponse(): Response {
  return Response.json({
    ok: true,
    database: true,
    schemaReady: true,
    apiRateLimitConfigured: true,
    missingColumns: [],
    workerBuild: "manual-sync-rate-limit-primary-photo-v1",
  });
}

test("cloud refresh uses an authenticated no-store GET and does not submit a local snapshot", async () => {
  const originalFetch = globalThis.fetch;
  let requestInit: RequestInit | undefined;

  globalThis.fetch = async (input, init) => {
    if (input === "/api/health") return workerHealthResponse();
    assert.equal(input, "/api/sync/plants");
    requestInit = init;
    return new Response(
      JSON.stringify({
        plants: [],
        syncedAt: "2026-12-02T12:00:00.000Z",
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  try {
    const result = await getPlantsFromCloud();

    assert.equal(requestInit?.method, "GET");
    assert.equal(requestInit?.credentials, "include");
    assert.equal(requestInit?.cache, "no-store");
    assert.equal("body" in (requestInit ?? {}), false);
    assert.deepEqual(result.plants, []);
    assert.equal(result.syncedAt, "2026-12-02T12:00:00.000Z");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("cloud refresh rejects malformed snapshots instead of clearing local data", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    if (input === "/api/health") return workerHealthResponse();
    return new Response(JSON.stringify({ plants: "not-an-array" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    await assert.rejects(
      getPlantsFromCloud(),
      /некорректный снимок сада/i,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
