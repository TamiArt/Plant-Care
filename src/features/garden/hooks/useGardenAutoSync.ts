import { logGardenSync } from "../sync/syncLogger";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  getAllPlantPhotos,
  getAllPlantRecords,
  getMetaValue,
  setMetaValue,
} from "../repository/gardenRepository";
import { finishPullAfterQueuedPush } from "./finishPullAfterQueuedPush";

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
  // Shared promise for either an active push or pull. Callers must await the
  // actual operation and any push queued while a pull was in progress.
  const activeOperationPromiseRef = useRef<Promise<AutoSyncResult> | null>(null);
  const pendingRef = useRef(false);
  const needsPushRef = useRef(false);
  const initializedUserRef = useRef<string | null>(null);
  const verifiedAccountOwnerUserRef = useRef<string | null>(null);
  const initialSyncStartedForUserRef = useRef<string | null>(null);
  const lastRefreshAttemptAtRef = useRef(0);
  const [readyUserId, setReadyUserId] = useState<string | null>(null);
  const [accountMismatch, setAccountMismatch] = useState(false);
  const [accountOwnershipNeedsConfirmation, setAccountOwnershipNeedsConfirmation] = useState(false);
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

  useEffect(() => {
    const blockedReasons: string[] = [];
    if (!userId) blockedReasons.push("no-authenticated-user");
    if (authLoading) blockedReasons.push("auth-loading");
    if (gardenLoading) blockedReasons.push("garden-loading");
    if (accountMismatch) blockedReasons.push("account-owner-mismatch");
    if (userId && readyUserId !== userId) blockedReasons.push("account-owner-not-verified");
    logGardenSync(canSync ? "orchestrator.gate-open" : "orchestrator.gate-closed", {
      canSync,
      authenticated: Boolean(userId),
      authLoading,
      gardenLoading,
      accountMismatch,
      readyUser: Boolean(readyUserId),
      reasons: blockedReasons.join(",") || null,
      online: typeof navigator === "undefined" ? null : navigator.onLine,
      visibility: typeof document === "undefined" ? "unknown" : document.visibilityState,
    }, canSync ? "info" : "warn");
  }, [accountMismatch, authLoading, canSync, gardenLoading, readyUserId, userId]);

  const runSync = useCallback(async (): Promise<AutoSyncResult> => {
    if (!canSync || !userId) {
      logGardenSync("orchestrator.push-blocked", {
        authenticated: Boolean(userId),
        authLoading,
        gardenLoading,
        accountMismatch,
        readyUser: Boolean(readyUserId),
        reason: !userId ? "no-authenticated-user" : authLoading ? "auth-loading" : gardenLoading ? "garden-loading" : accountMismatch ? "account-owner-mismatch" : "account-owner-not-verified",
      }, "warn");
      return { ok: false, error: "Синхронизация пока недоступна." };
    }

    if (runningRef.current) {
      pendingRef.current = true;
      needsPushRef.current = true;
      logGardenSync("orchestrator.push-queued", { reason: "another-sync-is-running" });
      // A caller waiting for import confirmation must await the active pass,
      // including the queued follow-up, rather than receiving a false success.
      return activeOperationPromiseRef.current ?? {
        ok: false,
        error: "Синхронизация уже выполняется; подтверждение результата пока недоступно.",
      };
    }

    runningRef.current = true;
    const startedAt = Date.now();
    logGardenSync("orchestrator.push.started", { trigger: "initial-or-local-change-or-manual" });
    const syncPromise = (async (): Promise<AutoSyncResult> => {
      let result: AutoSyncResult = { ok: true };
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
    })();
    activeOperationPromiseRef.current = syncPromise;

    try {
      return await syncPromise;
    } finally {
      runningRef.current = false;
      if (activeOperationPromiseRef.current === syncPromise) {
        activeOperationPromiseRef.current = null;
      }
    }
  }, [
    accountMismatch,
    authLoading,
    canSync,
    gardenLoading,
    readyUserId,
    syncWithCloud,
    userId,
  ]);

  const runRefresh = useCallback(async (): Promise<AutoSyncResult> => {
    if (!canSync || !userId) {
      logGardenSync("orchestrator.pull-blocked", {
        authenticated: Boolean(userId),
        authLoading,
        gardenLoading,
        accountMismatch,
        readyUser: Boolean(readyUserId),
        reason: !userId ? "no-authenticated-user" : authLoading ? "auth-loading" : gardenLoading ? "garden-loading" : accountMismatch ? "account-owner-mismatch" : "account-owner-not-verified",
      }, "warn");
      return { ok: false, error: "Синхронизация пока недоступна." };
    }

    // A full push already includes a fresh server snapshot. If any operation
    // is active, share its promise instead of reporting a premature failure.
    if (runningRef.current) {
      logGardenSync("orchestrator.pull-joined-active-operation");
      return activeOperationPromiseRef.current ?? {
        ok: false,
        error: "Синхронизация уже выполняется; результат пока недоступен.",
      };
    }

    runningRef.current = true;
    const startedAt = Date.now();
    logGardenSync("orchestrator.pull.started", { trigger: "focus-visibility-or-periodic" });
    const refreshPromise = (async (): Promise<AutoSyncResult> => {
      let result: AutoSyncResult = { ok: false, error: "Не удалось обновить сад из облака." };
      try {
        result = await refreshFromCloud();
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
      } finally {
        runningRef.current = false;
        activeOperationPromiseRef.current = null;
      }

      // A local mutation/import may have arrived during the pull. Do not let
      // the waiting caller resolve until the queued push is acknowledged.
      const shouldFlushQueuedPush = pendingRef.current && canSync;
      if (shouldFlushQueuedPush) pendingRef.current = false;
      return await finishPullAfterQueuedPush(
        result,
        shouldFlushQueuedPush,
        runSync,
      );
    })();
    activeOperationPromiseRef.current = refreshPromise;
    return refreshPromise;
  }, [accountMismatch, authLoading, canSync, gardenLoading, readyUserId, refreshFromCloud, runSync, userId]);

  useEffect(() => {
    if (authLoading || gardenLoading) {
      logGardenSync("orchestrator.initialization-waiting", { authLoading, gardenLoading });
      setInitialSyncReady(false);
      setReadyUserId(null);
      return;
    }

    if (!userId) {
      logGardenSync("orchestrator.initialization-skipped", { reason: "no-authenticated-user" }, "warn");
      initializedUserRef.current = null;
      verifiedAccountOwnerUserRef.current = null;
      initialSyncStartedForUserRef.current = null;
      needsPushRef.current = false;
      setAccountMismatch(false);
      setAccountOwnershipNeedsConfirmation(false);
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
    setAccountOwnershipNeedsConfirmation(false);
    needsPushRef.current = false;
    initializedUserRef.current = userId;
    verifiedAccountOwnerUserRef.current = null;
    logGardenSync("account.ownership-check.started", { ownerMarkerKeyAvailable: true });
    initialSyncStartedForUserRef.current = null;
    previousChangeVersionRef.current = localChangeVersion;
    let active = true;

    void (async () => {
      try {
        const owner = await getMetaValue<unknown>(ACCOUNT_OWNER_META_KEY);

        logGardenSync("account.ownership-check.completed", {
          ownerMarkerPresent: typeof owner === "string",
          ownerMatchesSession: owner === userId,
        });
        if (active && typeof owner === "string" && owner !== userId) {
          logGardenSync("account.ownership-mismatch", { action: "sync-blocked-to-protect-local-data" }, "error");
          setAccountMismatch(true);
          setAccountOwnershipNeedsConfirmation(false);
          setInitialSyncReady(false);
          setReadyUserId(null);
          return;
        }

        if (active && owner !== userId) {
          // A missing marker does not prove that a populated local garden
          // belongs to the currently signed-in account. Require an explicit
          // user confirmation before associating existing local data.
          const [localPlants, localPhotos, legacyGlobalNotes] = await Promise.all([
            getAllPlantRecords(),
            getAllPlantPhotos(),
            getMetaValue<unknown>("garden:globalCareNotes"),
          ]);
          const legacyGlobalNoteCount = Array.isArray(legacyGlobalNotes)
            ? legacyGlobalNotes.length
            : legacyGlobalNotes === undefined || legacyGlobalNotes === null
              ? 0
              : 1;
          if (localPlants.length > 0 || localPhotos.length > 0 || legacyGlobalNoteCount > 0) {
            logGardenSync("account.ownership-confirmation-required", {
              localPlantCount: localPlants.length,
              localPhotoCount: localPhotos.length,
              legacyGlobalNoteCount,
            }, "warn");
            if (active) {
              setAccountOwnershipNeedsConfirmation(true);
              setInitialSyncReady(false);
              setReadyUserId(null);
            }
            return;
          }
          await setMetaValue(ACCOUNT_OWNER_META_KEY, userId);
        }
      } catch (error) {
        logGardenSync("account.ownership-check-failed", {
          error: error instanceof Error ? error.message : "IndexedDB metadata read/write failed",
          active,
          retryRequiresReload: true,
        }, "error");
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
      } catch (error) {
        logGardenSync("account.last-sync-marker-read-failed", {
          error: error instanceof Error ? error.message : "unknown",
        }, "warn");
        // A missing local sync marker must never block local app usage.
      }

      if (active) {
        setReadyUserId(userId);
        setInitialSyncReady(true);
        logGardenSync("account.sync-ready", { accountOwnerVerified: true });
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

    logGardenSync("orchestrator.listeners-attached", {
      intervalMs: 60_000,
      triggers: "focus,visibilitychange,online,interval",
    });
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

  const confirmAccountOwnership = useCallback(async (): Promise<boolean> => {
    if (!userId || authLoading || gardenLoading || !accountOwnershipNeedsConfirmation) {
      return false;
    }
    try {
      const owner = await getMetaValue<unknown>(ACCOUNT_OWNER_META_KEY);
      if (initializedUserRef.current !== userId) {
        logGardenSync("account.ownership-confirmation-rejected", {
          reason: "authenticated-account-changed-before-confirmation",
        }, "warn");
        return false;
      }
      if (owner === userId) {
        verifiedAccountOwnerUserRef.current = userId;
      } else if (owner === undefined || owner === null) {
        await setMetaValue(ACCOUNT_OWNER_META_KEY, userId);
        verifiedAccountOwnerUserRef.current = userId;
      } else {
        logGardenSync("account.ownership-confirmation-rejected", {
          reason: "owner-marker-changed-before-confirmation",
        }, "error");
        setAccountMismatch(true);
        setAccountOwnershipNeedsConfirmation(false);
        return false;
      }

      logGardenSync("account.ownership-confirmed-by-user", {
        localGardenClaimed: true,
      });
      setAccountMismatch(false);
      setAccountOwnershipNeedsConfirmation(false);
      setReadyUserId(userId);
      setInitialSyncReady(true);
      return true;
    } catch (error) {
      logGardenSync("account.ownership-confirmation-failed", {
        error: error instanceof Error ? error.message : "IndexedDB write failed",
      }, "error");
      return false;
    }
  }, [accountOwnershipNeedsConfirmation, authLoading, gardenLoading, userId]);

  return {
    syncNow: runSync,
    refreshNow: runRefresh,
    initialSyncReady,
    lastSyncedAt,
    accountMismatch,
    accountOwnershipNeedsConfirmation,
    confirmAccountOwnership,
  };
}
