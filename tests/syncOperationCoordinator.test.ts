import assert from "node:assert/strict";
import test from "node:test";
import { finishPullAfterQueuedPush } from "../src/features/garden/hooks/finishPullAfterQueuedPush.ts";

test("pull completion waits for the queued push acknowledgement", async () => {
  let releasePush!: (result: { ok: boolean; syncedAt?: string }) => void;
  let pushStarted = false;
  const queuedPush = new Promise<{ ok: boolean; syncedAt?: string }>((resolve) => {
    releasePush = resolve;
  });

  const completion = finishPullAfterQueuedPush(
    { ok: true, syncedAt: "pull-time" },
    true,
    () => {
      pushStarted = true;
      return queuedPush;
    },
  );

  await Promise.resolve();
  assert.equal(pushStarted, true);
  let settled = false;
  void completion.then(() => { settled = true; });
  await Promise.resolve();
  assert.equal(settled, false, "the pull caller must remain pending until the queued push is acknowledged");

  releasePush({ ok: true, syncedAt: "push-time" });
  assert.deepEqual(await completion, { ok: true, syncedAt: "push-time" });
});

test("pull completion propagates a queued push failure instead of reporting pull-only success", async () => {
  const result = await finishPullAfterQueuedPush(
    { ok: true, syncedAt: "pull-time" },
    true,
    async () => ({ ok: false, error: "photo upload failed" }),
  );
  assert.deepEqual(result, { ok: false, error: "photo upload failed" });
});

test("pull completion returns the pull result when no local mutation was queued", async () => {
  const result = await finishPullAfterQueuedPush(
    { ok: true, syncedAt: "pull-time" },
    false,
    async () => {
      throw new Error("must not run");
    },
  );
  assert.deepEqual(result, { ok: true, syncedAt: "pull-time" });
});
