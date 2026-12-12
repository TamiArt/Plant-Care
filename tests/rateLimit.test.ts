import assert from "node:assert/strict";
import test from "node:test";
import { enforceUserRateLimit } from "../worker/auth.ts";

test("per-user rate limit allows requests while the Cloudflare binding allows them", async () => {
  let received: { key: string } | null = null;
  const env = {
    APP_ENV: "production",
    API_RATE_LIMITER: {
      limit: async (options: { key: string }) => {
        received = options;
        return { success: true };
      },
    },
  } as never;

  assert.equal(await enforceUserRateLimit(env, "account-123"), null);
  assert.deepEqual(received, { key: "account-123" });
});

test("rate limit rejection returns 429 and Retry-After", async () => {
  const env = {
    APP_ENV: "production",
    API_RATE_LIMITER: {
      limit: async () => ({ success: false }),
    },
  } as never;

  const response = await enforceUserRateLimit(env, "account-123");
  assert.equal(response?.status, 429);
  assert.equal(response?.headers.get("Retry-After"), "60");
  assert.match(await response!.text(), /rate_limit_exceeded/);
});

test("production fails closed when the rate limit binding is missing", async () => {
  const response = await enforceUserRateLimit({ APP_ENV: "production" } as never, "account-123");
  assert.equal(response?.status, 503);
  assert.match(await response!.text(), /rate_limit_unavailable/);
});

test("production fails closed when the rate limit service throws", async () => {
  const env = {
    APP_ENV: "production",
    API_RATE_LIMITER: {
      limit: async () => { throw new Error("binding unavailable"); },
    },
  } as never;

  const response = await enforceUserRateLimit(env, "account-123");
  assert.equal(response?.status, 503);
  assert.match(await response!.text(), /rate_limit_check_failed/);
});

test("local development remains usable without a deployed rate limit binding", async () => {
  assert.equal(
    await enforceUserRateLimit({ APP_ENV: "development" } as never, "account-123"),
    null,
  );
});
