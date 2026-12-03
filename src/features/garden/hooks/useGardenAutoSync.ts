import { logGardenSync } from "../sync/syncLogger";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  getMetaValue,
  setMetaValue,
} from "../repository/gardenRepository";

export interface AutoSyncResult {
  ok: boolean;
  error?: string;
  syncedAt?: string;
}

export interface UseGardenAutoSyncOptions {
  userId: string | null;
  authLoading: boolean;
  gardenLoading: boolean;
  localChangeVersion: number;
  syncWithCloud: () => Promise<AutoSyncResult>;
  refreshFromCloud: () => Promise<AutoSyncResult>;
}

const ACCOUNT_OWNER_META_KEY = "garden:accountOwnerUserId";

function lastSyncMetaKey(userId: string): string {
  return `garden:lastSyncedAt:${userId}`;
}

/**
 * Event-driven sync policy:
 * - perform one cloud reconciliation after the authenticated local garden is ready;
 * - refresh remote changes on focus/visibility and periodically while visible;
 * - synchronize after a successful local garden mutation;
 * - keep manual sync available through syncNow;
 * - if a new local mutation happens during an active sync, queue one pass;
 * - a failed sync is not retried until another local mutation or manual action.
 *
 * Local IndexedDB remains the source of truth. Initial reconciliation starts
 * only after authentication and local storage are both ready.
 */
export function useGardenAutoSync({
  userId,
  authLoading,
  gardenLoading,
  localChangeVersion,
  syncWithCloud,
  refreshFromCloud,
}: UseGardenAutoSyncOptions) {
  const runningRef = useRef(false);
  const pendingRef = useRef(false);
  const needsPushRef = useRef(false);
  const initializedUserRef = useRef<string | null>(null);
  const verifiedAccountOwnerUserRef = useRef<string | null>(null);
  const initialSyncStartedForUserRef = useRef<string | null>(null);
  const lastRefreshAttemptAtRef = useRef(0);
  const [readyUserId, setReadyUserId] = useState<string | null>(null);
  const [accountMismatch, setAccountMismatch] = useState(false);
  const previousChangeVersionRef = useRef(localChangeVersion);
  const [initialSyncReady, setInitialSyncReady] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const canSync = Boolean(
    userId &&
    !authLoading &&
    !gardenLoading &&
    !accountMismatch &&
    readyUserId === userId,
  );

  const runSync = useCallback(async (): Promise<AutoSyncResult> => {
    if (!canSync || !userId) {
      return {
        ok: false,
        error: "Синхронизация пока недоступна.",
      };
    }

    if (runningRef.current) {
      pendingRef.current = true;
      needsPushRef.current = true;
      logGardenSync("orchestrator.push-queued", { reason: "another-sync-is-running" });
      return { ok: true };
    }

    runningRef.current = true;
    const startedAt = Date.now();
    logGardenSync("orchestrator.push.started", { trigger: "initial-or-local-change-or-manual" });
    let result: AutoSyncResult = { ok: true };

    try {
      do {
        pendingRef.current = false;
        result = await syncWithCloud();
        needsPushRef.current = !result.ok;

        if (result.syncedAt) {
          setLastSyncedAt(result.syncedAt);
          try {
            await setMetaValue(
              lastSyncMetaKey(userId),
              result.syncedAt,
            );
          } catch {
            // Sync itself succeeded; metadata is only a local convenience.
          }
        }
      } while (pendingRef.current && canSync);

      logGardenSync(result.ok ? "orchestrator.push.completed" : "orchestrator.push.failed", {
        durationMs: Date.now() - startedAt,
        syncedAt: result.syncedAt ?? null,
        error: result.error ?? null,
      }, result.ok ? "info" : "error");
      return result;
    } finally {
      runningRef.current = false;
    }
  }, [
    canSync,
    syncWithCloud,
    userId,
  ]);

  const runRefresh = useCallback(async (): Promise<AutoSyncResult> => {
    if (!canSync || !userId) {
      return { ok: false, error: "Синхронизация пока недоступна." };
    }

    // A full push already includes a fresh server snapshot. Avoid overlapping
    // reads/writes; local mutations queue a full sync through runSync.
    if (runningRef.current) {
      logGardenSync("orchestrator.pull-skipped", { reason: "another-sync-is-running" }, "warn");
      return { ok: false, error: "Синхронизация уже выполняется." };
    }

    runningRef.current = true;
    const startedAt = Date.now();
    logGardenSync("orchestrator.pull.started", { trigger: "focus-visibility-or-periodic" });
    try {
      const result = await refreshFromCloud();
      logGardenSync(result.ok ? "orchestrator.pull.completed" : "orchestrator.pull.failed", {
        durationMs: Date.now() - startedAt,
        syncedAt: result.syncedAt ?? null,
        error: result.error ?? null,
      }, result.ok ? "info" : "error");
      if (result.syncedAt) {
        setLastSyncedAt(result.syncedAt);
        try {
          await setMetaValue(lastSyncMetaKey(userId), result.syncedAt);
        } catch {
          // The server refresh succeeded; local timestamp is only a hint.
        }
      }
      return result;
    } finally {
      runningRef.current = false;
      if (pendingRef.current) {
        pendingRef.current = false;
        void runSync();
      }
    }
  }, [canSync, refreshFromCloud, runSync, userId]);

  useEffect(() => {
    if (authLoading || gardenLoading) {
      setInitialSyncReady(false);
      setReadyUserId(null);
      return;
    }

    if (!userId) {
      initializedUserRef.current = null;
      verifiedAccountOwnerUserRef.current = null;
      initialSyncStartedForUserRef.current = null;
      needsPushRef.current = false;
      setAccountMismatch(false);
      setReadyUserId(null);
      pendingRef.current = false;
      previousChangeVersionRef.current = localChangeVersion;
      setLastSyncedAt(null);
      setInitialSyncReady(true);
      return;
    }

    if (initializedUserRef.current === userId) {
      if (verifiedAccountOwnerUserRef.current === userId) {
        setReadyUserId(userId);
        setInitialSyncReady(true);
      }
      return;
    }

    setInitialSyncReady(false);
    setReadyUserId(null);
    setAccountMismatch(false);
    needsPushRef.current = false;
    initializedUserRef.current = userId;
    verifiedAccountOwnerUserRef.current = null;
    initialSyncStartedForUserRef.current = null;
    previousChangeVersionRef.current = localChangeVersion;
    let active = true;

    void (async () => {
      try {
        const owner = await getMetaValue<unknown>(ACCOUNT_OWNER_META_KEY);

        if (active && typeof owner === "string" && owner !== userId) {
          logGardenSync("account.ownership-mismatch", {}, "error");
          logGardenSync("account.ownership-check-failed", {}, "error");
          setAccountMismatch(true);
          setInitialSyncReady(false);
          setReadyUserId(null);
          return;
        }

        if (active && owner !== userId) {
          await setMetaValue(ACCOUNT_OWNER_META_KEY, userId);
        }
      } catch {
        if (active) {
          // Fail closed: never upload a local garden if its account ownership
          // cannot be established reliably.
          setAccountMismatch(true);
          setInitialSyncReady(false);
          setReadyUserId(null);
        }
        return;
      }

      if (active) {
        verifiedAccountOwnerUserRef.current = userId;
      }

      try {
        const stored = await getMetaValue<unknown>(
          lastSyncMetaKey(userId),
        );

        if (
          active &&
          typeof stored === "string" &&
          Number.isFinite(Date.parse(stored))
        ) {
          setLastSyncedAt(stored);
        }
      } catch {
        // A missing local sync marker must never block local app usage.
      }

      if (active) {
        setReadyUserId(userId);
        setInitialSyncReady(true);
      }
    })();

    return () => {
      active = false;
    };
  }, [
    authLoading,
    gardenLoading,
    userId,
  ]);

  useEffect(() => {
    if (!canSync || !userId || readyUserId !== userId) {
      return;
    }

    if (initialSyncStartedForUserRef.current === userId) {
      return;
    }

    // Fetch/merge the cloud snapshot once per authenticated session. A failed
    // initial sync is not retried automatically; manual sync or a new local
    // mutation remains the explicit retry path.
    initialSyncStartedForUserRef.current = userId;
    logGardenSync("orchestrator.initial-sync-scheduled");
    void runSync();
  }, [
    canSync,
    readyUserId,
    runSync,
    userId,
  ]);

  useEffect(() => {
    if (!canSync || !userId || !initialSyncReady || readyUserId !== userId) {
      previousChangeVersionRef.current = localChangeVersion;
      return;
    }

    if (previousChangeVersionRef.current === localChangeVersion) {
      return;
    }

    previousChangeVersionRef.current = localChangeVersion;
    void runSync();
  }, [
    canSync,
    initialSyncReady,
    readyUserId,
    localChangeVersion,
    runSync,
    userId,
  ]);

  useEffect(() => {
    if (!canSync || !userId || !initialSyncReady || readyUserId !== userId) {
      return;
    }

    const refreshIfDue = (retryPendingPush = false) => {
      if (document.visibilityState !== "visible") {
        logGardenSync("orchestrator.pull-skipped", { reason: "document-hidden" });
        return;
      }

      const now = Date.now();
      if (now - lastRefreshAttemptAtRef.current < 15_000) {
        return;
      }

      lastRefreshAttemptAtRef.current = now;
      if (needsPushRef.current) {
        logGardenSync("orchestrator.pull-skipped", { reason: "pending-local-push", retryPendingPush });
        if (retryPendingPush) void runSync();
        return;
      }
      void runRefresh();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        refreshIfDue(true);
      }
    };

    const handleOnline = () => {
      // Flush local changes that could not be uploaded while offline.
      void runSync();
    };

    const handleFocus = () => refreshIfDue(true);

    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("online", handleOnline);

    const intervalId = window.setInterval(refreshIfDue, 60_000);

    return () => {
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("online", handleOnline);
      window.clearInterval(intervalId);
    };
  }, [
    canSync,
    initialSyncReady,
    readyUserId,
    runRefresh,
    runSync,
    userId,
  ]);

  return {
    syncNow: runSync,
    refreshNow: runRefresh,
    initialSyncReady,
    lastSyncedAt,
    accountMismatch,
  };
}
