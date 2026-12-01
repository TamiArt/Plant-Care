import { PwaStatus, usePwa } from "../features/pwa";

export function AppPwaStatus({ storageError }: { storageError: string | null }) {
  const {
    canInstall,
    install,
    closeInstall,
    isOnline,
    offlineReady,
    updateAvailable,
    applyUpdate,
  } = usePwa();

  return (
    <PwaStatus
      canInstall={canInstall}
      isOnline={isOnline}
      offlineReady={offlineReady}
      updateAvailable={updateAvailable}
      storageError={storageError}
      onInstall={install}
      onUpdate={applyUpdate}
      closeInstall={closeInstall}
    />
  );
}
