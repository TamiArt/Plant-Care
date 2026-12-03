import { logGardenSync } from "../../garden/sync/syncLogger";
import { useCallback, useEffect, useState } from "react";

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const INSTALL_HIDDEN_KEY = "plantcare-install-hidden";
const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

export function usePwa() {
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [offlineReady, setOfflineReady] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [isApplyingUpdate, setIsApplyingUpdate] = useState(false);
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | null>(null);

  useEffect(() => {
    const onInstallPrompt = (event: Event) => {
      if (localStorage.getItem(INSTALL_HIDDEN_KEY) === "true") {
        setInstallPrompt(null);
        return;
      }
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      localStorage.setItem(INSTALL_HIDDEN_KEY, "true");
      setInstallPrompt(null);
    };
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);

    window.addEventListener("beforeinstallprompt", onInstallPrompt);
    window.addEventListener("appinstalled", onInstalled);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    let active = true;
    let currentRegistration: ServiceWorkerRegistration | null = null;
    let updateInterval: number | undefined;

    const checkForUpdates = async () => {
      if (!active || !currentRegistration || document.visibilityState !== "visible") return;
      try {
        await currentRegistration.update();
        const waiting = Boolean(currentRegistration.waiting);
        logGardenSync("pwa.update-check.completed", {
          waitingWorkerAvailable: waiting,
          controllerAvailable: Boolean(navigator.serviceWorker.controller),
        });
        if (active && waiting) setUpdateAvailable(true);
      } catch (error) {
        // A transient network failure must not affect local plant data or app startup.
        logGardenSync("pwa.update-check.failed", {
          error: error instanceof Error ? error.message : "unknown",
        }, "warn");
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void checkForUpdates();
    };

    const onFocus = () => void checkForUpdates();

    if ("serviceWorker" in navigator && import.meta.env.PROD) {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/", updateViaCache: "none" })
        .then(async nextRegistration => {
          if (!active) return;
          currentRegistration = nextRegistration;
          setRegistration(nextRegistration);

          const syncWorkerState = () => {
            if (!active) return;
            if (nextRegistration.waiting) {
              setUpdateAvailable(true);
            }
          };

          const watchWorker = (worker: ServiceWorker | null) => {
            if (!worker) return;
            const onStateChange = () => {
              if (worker.state !== "installed") return;
              if (nextRegistration.waiting || navigator.serviceWorker.controller) {
                setUpdateAvailable(true);
              } else {
                setOfflineReady(true);
              }
            };
            worker.addEventListener("statechange", onStateChange);
            onStateChange();
          };

          syncWorkerState();
          watchWorker(nextRegistration.installing);
          nextRegistration.addEventListener("updatefound", () => {
            watchWorker(nextRegistration.installing);
          });

          // Check immediately on every app launch, including launches from
          // an installed home-screen PWA shortcut. The browser's default
          // update cadence alone can otherwise leave a long-lived PWA stale.
          void checkForUpdates();
          updateInterval = window.setInterval(checkForUpdates, UPDATE_CHECK_INTERVAL_MS);
          document.addEventListener("visibilitychange", onVisibilityChange);
          window.addEventListener("focus", onFocus);
        })
        .catch(error => {
          logGardenSync("pwa.service-worker-registration-failed", {
            error: error instanceof Error ? error.message : "unknown",
          }, "error");
        });
    }

    return () => {
      active = false;
      if (updateInterval !== undefined) window.clearInterval(updateInterval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("beforeinstallprompt", onInstallPrompt);
      window.removeEventListener("appinstalled", onInstalled);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const install = useCallback(async () => {
    if (!installPrompt) return;
    try {
      await installPrompt.prompt();
      const result = await installPrompt.userChoice;
      if (result.outcome === "accepted") {
        localStorage.setItem(INSTALL_HIDDEN_KEY, "true");
      }
    } finally {
      setInstallPrompt(null);
    }
  }, [installPrompt]);

  const closeInstall = useCallback(() => {
    localStorage.setItem(INSTALL_HIDDEN_KEY, "true");
    setInstallPrompt(null);
  }, []);

  const applyUpdate = useCallback(async () => {
    if (!registration) {
      logGardenSync("pwa.update.apply-blocked", { reason: "registration-unavailable" }, "error");
      setIsApplyingUpdate(false);
      return;
    }

    if (isApplyingUpdate) return;
    setIsApplyingUpdate(true);
    logGardenSync("pwa.update.apply-requested", {
      waitingWorkerAvailable: Boolean(registration.waiting),
      installingWorkerState: registration.installing?.state ?? null,
    });

    if (!registration.waiting) {
      try {
        await registration.update();
      } catch (error) {
        logGardenSync("pwa.update.refresh-failed", {
          error: error instanceof Error ? error.message : "unknown",
        }, "error");
        setIsApplyingUpdate(false);
        return;
      }
    }

    const waitingWorker = registration.waiting;
    if (!waitingWorker) {
      logGardenSync("pwa.update.apply-blocked", {
        reason: "no-waiting-worker-after-update-check",
        installingWorkerState: registration.installing?.state ?? null,
      }, "warn");
      setUpdateAvailable(false);
      setIsApplyingUpdate(false);
      return;
    }

    let controllerChanged = false;
    const onControllerChange = () => {
      controllerChanged = true;
      logGardenSync("pwa.update.controller-changed", { action: "reload" });
      window.location.reload();
    };

    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange, { once: true });
    waitingWorker.addEventListener("statechange", () => {
      logGardenSync("pwa.update.worker-state", { state: waitingWorker.state });
    });
    logGardenSync("pwa.update.skip-waiting-sent", { workerState: waitingWorker.state });
    waitingWorker.postMessage({ type: "SKIP_WAITING" });

    window.setTimeout(() => {
      if (!controllerChanged) {
        setIsApplyingUpdate(false);
        logGardenSync("pwa.update.controller-change-timeout", {
          workerState: waitingWorker.state,
          controllerAvailable: Boolean(navigator.serviceWorker.controller),
        }, "error");
      }
    }, 15_000);
  }, [isApplyingUpdate, registration]);

  return {
    canInstall: Boolean(installPrompt),
    install,
    closeInstall,
    isOnline,
    offlineReady,
    updateAvailable,
    isApplyingUpdate,
    applyUpdate,
  };
}
