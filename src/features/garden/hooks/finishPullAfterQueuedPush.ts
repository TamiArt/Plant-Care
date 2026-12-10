import type { AutoSyncResult } from "./useGardenAutoSync";

/**
 * A pull can overlap a local mutation. In that case its caller must not
 * resolve until the queued push has completed and been acknowledged.
 */
export async function finishPullAfterQueuedPush(
  pullResult: AutoSyncResult,
  shouldFlushQueuedPush: boolean,
  runQueuedPush: () => Promise<AutoSyncResult>,
): Promise<AutoSyncResult> {
  if (!shouldFlushQueuedPush) return pullResult;
  return await runQueuedPush();
}
