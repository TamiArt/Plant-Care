import { PwaStatus, usePwa } from "../features/pwa";

export function AppPwaStatus({ storageError }: { storageError: string | null }) {
  const {
    canInstall,
    install,
    closeInstall,
    isOnline,
    offlineReady,
    updateAvailable,
    isApplyingUpdate,
    applyUpdate,
  } = usePwa();

  return (
    <PwaStatus
      canInstall={canInstall}
      isOnline={isOnline}
      offlineReady={offlineReady}
      updateAvailable={updateAvailable}
      isUpdating={isApplyingUpdate}
      storageError={storageError}
      onInstall={install}
      onUpdate={applyUpdate}
      closeInstall={closeInstall}
    />
  );
}
