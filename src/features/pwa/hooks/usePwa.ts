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
        if (active && currentRegistration.waiting) setUpdateAvailable(true);
      } catch (error) {
        // A transient network failure must not affect local plant data or app startup.
        console.info("PlantCare update check deferred", error);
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
          console.warn("Service worker registration failed", error);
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

  const applyUpdate = useCallback(() => {
    const waitingWorker = registration?.waiting;
    if (!waitingWorker) {
      void registration?.update().then(() => {
        if (registration?.waiting) setUpdateAvailable(true);
      });
      return;
    }

    let reloaded = false;
    const onControllerChange = () => {
      if (reloaded) return;
      reloaded = true;
      window.location.reload();
    };

    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange, { once: true });
    waitingWorker.postMessage({ type: "SKIP_WAITING" });
  }, [registration]);

  return {
    canInstall: Boolean(installPrompt),
    install,
    closeInstall,
    isOnline,
    offlineReady,
    updateAvailable,
    applyUpdate,
  };
}
