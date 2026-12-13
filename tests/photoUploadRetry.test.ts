import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { uploadPhotoToCloud } from "../src/features/garden/sync/photos/photoSyncApi.ts";

const photo = {
  id: "photo-retry-test",
  plantId: "plant-retry-test",
  blob: new Blob(["photo-bytes"], { type: "image/webp" }),
  mimeType: "image/webp",
  width: 10,
  height: 10,
  createdAt: "2026-10-27T10:00:00.000Z",
};

test("photo PUT retries a transient server error and succeeds with the same idempotency identity", async () => {
  const originalFetch = globalThis.fetch;
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.fetch = (async (input, init) => {
    requests.push({ url: String(input), init });
    if (requests.length === 1) return Response.json({ error: "temporarily unavailable" }, { status: 503 });
    return new Response(null, { status: 204 });
  }) as typeof fetch;

  try {
    await uploadPhotoToCloud(photo, photo.createdAt);
    assert.equal(requests.length, 2);
    assert.equal(requests[0].url, requests[1].url);
    assert.equal(requests[0].init?.method, "PUT");
    assert.equal(requests[1].init?.method, "PUT");
    assert.equal((requests[0].init?.headers as Record<string, string>)["X-Plant-Id"], photo.plantId);
    assert.equal((requests[1].init?.headers as Record<string, string>)["X-Photo-Updated-At"], photo.createdAt);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("photo PUT retries a network interruption but stops after the bounded attempt count", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    if (calls < 3) throw new TypeError("network interrupted");
    return new Response(null, { status: 204 });
  }) as typeof fetch;

  try {
    await uploadPhotoToCloud(photo, photo.createdAt);
    assert.equal(calls, 3);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("photo PUT stops immediately on a rate-limit response", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return Response.json(
      { error: "Слишком много запросов" },
      { status: 429, headers: { "Retry-After": "60" } },
    );
  }) as typeof fetch;

  try {
    await assert.rejects(uploadPhotoToCloud(photo, photo.createdAt), /Слишком много запросов/);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("photo PUT does not retry ownership or validation conflicts", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return Response.json({ error: "photo is tombstoned" }, { status: 409 });
  }) as typeof fetch;

  try {
    await assert.rejects(uploadPhotoToCloud(photo, photo.createdAt), /photo is tombstoned/);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("photo PUT does not retry a client validation error", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return Response.json({ error: "invalid image" }, { status: 415 });
  }) as typeof fetch;

  try {
    await assert.rejects(uploadPhotoToCloud(photo, photo.createdAt), /invalid image/);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("production D1 preflight is read-only and checks the exact split database targets", () => {
  const script = readFileSync("scripts/verify-production-d1-preflight.mjs", "utf8");
  assert.match(script, /const appDatabase = "plantcare-garden-data"/);
  assert.match(script, /const authDatabase = "plantcare-db"/);
  assert.match(script, /4b4c5813-7736-4924-98fa-965912eb6319/);
  assert.match(script, /55937f6a-40ff-4cc9-bb5d-1ae53031e289/);
  assert.match(script, /SELECT name FROM d1_migrations/);
  assert.match(script, /pragma_table_info/);
  assert.doesNotMatch(script, /migrations apply|INSERT INTO|UPDATE [a-z_]+ SET|DELETE FROM|CREATE TABLE|DROP TABLE|ALTER TABLE/i);
  assert.match(script, /authGardenTables.length > 0/);
  assert.match(script, /process\.argv\.includes\("--allow-empty-garden"\)/);
  assert.match(script, /gardenIsEmpty/);
  assert.match(script, /only Cloudflare _cf_KV exists/);
});

test("dedicated production D1 preflight workflow does not migrate or deploy", () => {
  const workflow = readFileSync(".github/workflows/verify-production-d1-readonly.yml", "utf8");
  assert.match(workflow, /workflow_dispatch/);
  assert.match(workflow, /node scripts\/verify-production-d1-preflight\.mjs/);
  assert.doesNotMatch(workflow, /wrangler d1 migrations apply|wrangler deploy|wrangler publish/i);
});
