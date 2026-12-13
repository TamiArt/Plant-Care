import assert from "node:assert/strict";
import test from "node:test";

import {
  syncPlantsWithCloud,
} from "../src/features/garden/sync/syncRepository.ts";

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

test("retries a retryable concurrent sync conflict", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;

  globalThis.fetch = (async input => {
    if (input === "/api/health") return workerHealthResponse();
    calls += 1;

    if (calls === 1) {
      return Response.json(
        {
          error: "Concurrent sync conflict",
          retryable: true,
        },
        { status: 409 },
      );
    }

    return Response.json({
      plants: [],
      syncedAt: "2026-10-27T10:00:00.000Z",
    });
  }) as typeof fetch;

  try {
    const result = await syncPlantsWithCloud([]);

    assert.equal(calls, 2);
    assert.deepEqual(result.plants, []);
    assert.equal(result.syncedAt, "2026-10-27T10:00:00.000Z");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("does not retry a non-retryable conflict", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;

  globalThis.fetch = (async input => {
    if (input === "/api/health") return workerHealthResponse();
    calls += 1;
    return Response.json(
      { error: "Conflict" },
      { status: 409 },
    );
  }) as typeof fetch;

  try {
    await assert.rejects(
      syncPlantsWithCloud([]),
      /Conflict/,
    );
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("retries a transient server response with the same idempotent plant snapshot", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async input => {
    if (input === "/api/health") return workerHealthResponse();
    calls += 1;
    if (calls === 1) {
      return Response.json({ error: "temporarily unavailable" }, { status: 503 });
    }
    return Response.json({
      plants: [],
      syncedAt: "2026-10-27T10:00:00.000Z",
    });
  }) as typeof fetch;

  try {
    const result = await syncPlantsWithCloud([]);
    assert.equal(calls, 2);
    assert.deepEqual(result.plants, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("retries a network interruption during plant sync", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async input => {
    if (input === "/api/health") return workerHealthResponse();
    calls += 1;
    if (calls === 1) throw new TypeError("network interrupted");
    return Response.json({
      plants: [],
      syncedAt: "2026-10-27T10:00:00.000Z",
    });
  }) as typeof fetch;

  try {
    const result = await syncPlantsWithCloud([]);
    assert.equal(calls, 2);
    assert.deepEqual(result.plants, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("does not automatically retry a rate-limit response", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;

  globalThis.fetch = (async input => {
    if (input === "/api/health") return workerHealthResponse();
    calls += 1;
    return Response.json(
      { error: "Слишком много запросов. Подождите минуту и повторите попытку." },
      { status: 429, headers: { "Retry-After": "60" } },
    );
  }) as typeof fetch;

  try {
    await assert.rejects(
      syncPlantsWithCloud([]),
      /Слишком много запросов/,
    );
    assert.equal(calls, 1, "429 must stop this sync attempt without an automatic retry");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
