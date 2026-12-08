import { logGardenSync } from "../sync/syncLogger";
import {
  useCallback,
  useEffect,
  useState,
} from "react";

import type { PlantPhoto, UserPlant } from "../types";


import {
  clearLocalGarden,
  getAllPlantRecords,
  getAllPlants,
  replaceAllPlantRecords,
  resolveSyncedPlantRecords,
  replacePlants as replacePlantsInDb,
  importGardenBackup as importGardenBackupInDb,
} from "../repository/gardenRepository";

import {
  migrateLegacyStorage,
} from "../repository/migrateLegacyStorage";

import {
  migrateSyncMetadata,
} from "../repository/migrateSyncMetadata";
import { useGardenNoteActions } from "./useGardenNoteActions";
import { useGardenPlantActions } from "./useGardenPlantActions";
import type {
  AddPlantInput,
  GardenOperationResult,
  GardenSyncResult,
  GardenSyncStatus,
  UpdatePlantPhotoOptions,
} from "./gardenTypes";
export type {
  AddPlantInput,
  GardenOperationResult,
  GardenSyncResult,
  GardenSyncStatus,
  UpdatePlantPhotoOptions,
} from "./gardenTypes";

import {
  syncGarden,
} from "../sync/syncGarden";
import {
  getPlantsFromCloud,
  mergeCloudSnapshotWithLocalRecords,
} from "../sync/syncRepository";
import { downloadMissingPhotos } from "../sync/photos/syncPhotos";

function todayStr(): string {
  return new Date()
    .toISOString()
    .split("T")[0];
}

function nowIso(): string {
  return new Date()
    .toISOString();
}

function createId(): string {
  if (
    typeof crypto.randomUUID ===
    "function"
  ) {
    return crypto.randomUUID();
  }

  return (
    Math.random()
      .toString(36)
      .slice(2) +
    Date.now().toString(36)
  );
}

function errorMessage(
  error: unknown,
): string {
  if (
    error instanceof Error &&
    error.message
  ) {
    return error.message;
  }

  return "Не удалось сохранить данные.";
}

function createdAtFromPlant(
  plant: Partial<UserPlant>,
  fallback: string,
): string {
  if (
    typeof plant.createdAt ===
      "string" &&
    Number.isFinite(
      Date.parse(
        plant.createdAt,
      ),
    )
  ) {
    return plant.createdAt;
  }

  if (
    typeof plant.addedAt ===
      "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(
      plant.addedAt,
    )
  ) {
    return `${plant.addedAt}T00:00:00.000Z`;
  }

  return fallback;
}

/**
 * Импорт из резервной копии считается
 * новым локальным изменением.
 *
 * Поэтому updatedAt = время импорта.
 */
function sanitizeImportedPlant(
  plant: UserPlant,
  importTime: string,
): UserPlant {
  const value =
    plant as UserPlant & {
      photo?: unknown;
    };

  const {
    photo: _legacyPhoto,
    ...withoutLegacyPhoto
  } = value;

  return {
    ...withoutLegacyPhoto,

    photoId:
      typeof withoutLegacyPhoto
        .photoId === "string"
        ? withoutLegacyPhoto
            .photoId
        : null,

    deletedPhotoIds: Array.isArray(withoutLegacyPhoto.deletedPhotoIds)
      ? [...new Set(withoutLegacyPhoto.deletedPhotoIds.filter((id): id is string => typeof id === "string"))]
      : [],

    createdAt:
      createdAtFromPlant(
        withoutLegacyPhoto,
        importTime,
      ),

    updatedAt:
      importTime,

    deletedAt:
      typeof withoutLegacyPhoto.deletedAt === "string" &&
      Number.isFinite(Date.parse(withoutLegacyPhoto.deletedAt))
        ? withoutLegacyPhoto.deletedAt
        : null,
  };
}

export function useGarden() {
  const [
    plants,
    setPlants,
  ] = useState<UserPlant[]>(
    [],
  );

  const [
    isLoading,
    setIsLoading,
  ] = useState(true);

  const [
    storageError,
    setStorageError,
  ] = useState<
    string | null
  >(null);

  const [
    syncStatus,
    setSyncStatus,
  ] =
    useState<GardenSyncStatus>(
      "idle",
    );

  const [
    syncError,
    setSyncError,
  ] = useState<
    string | null
  >(null);

  const [
    lastSyncedAt,
    setLastSyncedAt,
  ] = useState<
    string | null
  >(null);

  const [
    localChangeVersion,
    setLocalChangeVersion,
  ] = useState(0);

  useEffect(() => {
    let active = true;

    void (async () => {
      const startedAt = Date.now();
      logGardenSync("garden.local-storage-initialization.started");
      try {
        /*
         * 1. Старая migration:
         * localStorage → IndexedDB.
         */
        let legacyMigrationWarning: string | null = null;
        try {
          const legacyReport = await migrateLegacyStorage();
          logGardenSync("garden.migration-legacy.completed", { ...legacyReport },
            legacyReport.skippedRecordCount > 0 ? "warn" : "info");
          if (legacyReport.skippedRecordCount > 0 || legacyReport.legacySourcePreserved) {
            legacyMigrationWarning = `Перенесено ${legacyReport.migratedPlantCount} из ${legacyReport.sourceRecordCount} старых растений; пропущено записей: ${legacyReport.skippedRecordCount}. Исходные данные localStorage сохранены. Не очищайте данные сайта до проверки этих записей.`;
          }
        } catch (legacyError) {
          legacyMigrationWarning = `Не удалось безопасно перенести старые данные: ${errorMessage(legacyError)} Исходный localStorage не удалялся; существующие данные IndexedDB будут загружены отдельно.`;
          let legacySourcePreserved = false;
          try {
            legacySourcePreserved = localStorage.getItem("plantcare_v1") !== null;
          } catch {
            // The storage error is already reported above; do not mask it.
          }
          logGardenSync("garden.migration-legacy.failed", {
            error: errorMessage(legacyError),
            legacySourcePreserved,
          }, "error");
        }

        /*
         * 2. Новая migration:
         * timestamps для sync.
         */
        await migrateSyncMetadata();
        logGardenSync("garden.migration-sync-metadata.completed");

        const storedPlants =
          await getAllPlants();
        logGardenSync("garden.local-storage-initialization.completed", {
          durationMs: Date.now() - startedAt,
          visiblePlantCount: storedPlants.length,
        });

        if (active) {
          setPlants(
            storedPlants,
          );

          setStorageError(
            legacyMigrationWarning,
          );
        }
      } catch (error) {
        logGardenSync("garden.local-storage-initialization.failed", {
          durationMs: Date.now() - startedAt,
          error: errorMessage(error),
        }, "error");
        if (active) {
          setStorageError(
            errorMessage(
              error,
            ),
          );
        }
      } finally {
        if (active) {
          setIsLoading(
            false,
          );
        }
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  const execute =
    useCallback(
      async (
        operation:
          () => Promise<void>,
        markAsLocalChange = true,
      ): Promise<
        GardenOperationResult
      > => {
        try {
          await operation();

          if (markAsLocalChange) {
            setLocalChangeVersion(version => version + 1);
            // A local write makes the garden unsynced immediately, before the
            // event-driven sync effect gets a chance to start.
            setSyncStatus("idle");
          }

          setStorageError(
            null,
          );

          return {
            ok: true,
          };
        } catch (error) {
          const message =
            errorMessage(
              error,
            );

          setStorageError(
            message,
          );

          return {
            ok: false,
            error: message,
          };
        }
      },
      [],
    );

  const plantActions = useGardenPlantActions({
    plants,
    setPlants,
    execute,
    createId,
    nowIso,
    todayStr,
  });

  const noteActions = useGardenNoteActions({
    mutatePlant: plantActions.mutatePlant,
    createId,
    todayStr,
  });

  // Keep the mutation callback in scope for history actions and track its identity.
  const { mutatePlant } = plantActions;

  const addHistoryEntry =
    useCallback(
      (
        id: string,

        field:
          | "wateringHistory"
          | "mistingHistory"
          | "fertilizingHistory",
      ) =>
        plantActions.mutatePlant(
          id,
          plant => {
            const today = todayStr();

            if (plant[field].includes(today)) {
              return plant;
            }

            return {
              ...plant,
              [field]: [
                ...plant[field],
                today,
              ],
            };
          },
        ),
      [mutatePlant],
    );

  const replacePlants =
    useCallback(
      async (
        nextPlants:
          UserPlant[],
      ): Promise<
        GardenOperationResult
      > => {
        const importTime =
          nowIso();

        const sanitized =
          nextPlants.map(
            plant =>
              sanitizeImportedPlant(
                plant,
                importTime,
              ),
          );

        return execute(
          async () => {
            await replacePlantsInDb(
              sanitized,
            );

            setPlants(
              sanitized.filter(
                plant =>
                  plant.deletedAt ===
                  null,
              ),
            );
          },
        );
      },
      [execute],
    );

  const importBackup = useCallback(
    async (
      nextPlants: UserPlant[],
      photos: PlantPhoto[],
      mode: "replace" | "merge",
      photosComplete: boolean,
    ): Promise<GardenOperationResult> => {
      const importTime = nowIso();
      const sanitized = nextPlants.map(plant => sanitizeImportedPlant(plant, importTime));
      return execute(async () => {
        await importGardenBackupInDb(sanitized, photos, mode, photosComplete);
        setPlants(await getAllPlants());
      });
    },
    [execute],
  );

  const reload =
    useCallback(
      async (): Promise<
        GardenOperationResult
      > =>
        execute(
          async () => {
            setPlants(
              await getAllPlants(),
            );
          },
          false,
        ),
      [execute],
    );

  const clearGarden =
    useCallback(
      async (): Promise<GardenOperationResult> =>
        execute(
          async () => {
            await clearLocalGarden();
            setPlants([]);
            setSyncStatus("idle");
            setSyncError(null);
            setLastSyncedAt(null);
          },
          false,
        ),
      [execute],
    );

  /**
   * Полная двусторонняя
   * синхронизация растений.
   *
   * Вызывается только когда
   * пользователь авторизован.
   */
  const syncWithCloud =
    useCallback(
      async (): Promise<
        GardenSyncResult
      > => {
        if (
          typeof navigator !==
            "undefined" &&
          !navigator.onLine
        ) {
          logGardenSync("garden.push.blocked-offline", {}, "warn");
          setSyncStatus(
            "offline",
          );

          setSyncError(
            null,
          );

          return {
            ok: false,

            error:
              "Нет подключения к интернету.",
          };
        }

        setSyncStatus("syncing");
        setSyncError(null);
        const operationStartedAt = Date.now();
        logGardenSync("garden.push.operation-started", { online: navigator.onLine });

        try {
          const localRecords =
            await getAllPlantRecords();

          logGardenSync("garden.push.snapshot-loaded", { localPlantCount: localRecords.length });
          const result =
            await syncGarden(
              localRecords,
            );

          const persistedPlants =
            await replaceAllPlantRecords(
              result.plants,
            );

          setPlants(current =>
            resolveSyncedPlantRecords(
              current,
              persistedPlants,
            ).filter(
              plant =>
                plant.deletedAt ===
                null,
            ),
          );

          logGardenSync("garden.push.operation-completed", {
            durationMs: Date.now() - operationStartedAt,
          });
          logGardenSync("garden.push.persisted", {
            confirmedPlantCount: persistedPlants.length,
            visiblePlantCount: persistedPlants.filter(plant => plant.deletedAt === null).length,
            syncedAt: result.syncedAt,
          });
          setLastSyncedAt(
            result.syncedAt,
          );

          setSyncStatus(
            "synced",
          );

          return {
            ok: true,

            syncedAt:
              result.syncedAt,
          };
        } catch (error) {
          const message =
            errorMessage(
              error,
            );

          logGardenSync("garden.push.operation-failed", {
            durationMs: Date.now() - operationStartedAt,
            error: message,
          }, "error");
          logGardenSync("garden.push.apply-failed", { error: message }, "error");
          setSyncStatus(
            "error",
          );

          setSyncError(
            message,
          );

          return {
            ok: false,
            error: message,
          };
        }
      },
      [],
    );

  /**
   * Read-only refresh from the shared account. It merges the remote snapshot
   * with the latest IndexedDB records and downloads missing photo binaries,
   * but never uploads local state from a device that may be stale.
   */
  const refreshFromCloud = useCallback(
    async (): Promise<GardenSyncResult> => {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        logGardenSync("garden.pull.blocked-offline", {}, "warn");
        setSyncStatus("offline");
        return { ok: false, error: "Нет подключения к интернету." };
      }

      setSyncStatus("syncing");
      setSyncError(null);
      const operationStartedAt = Date.now();
      logGardenSync("garden.pull.operation-started", { online: navigator.onLine });

      try {
        const remote = await getPlantsFromCloud();
        logGardenSync("garden.pull.snapshot-received", { remotePlantCount: remote.plants.length });
        // Re-read IndexedDB after the network request: local edits may have
        // happened while GET was in flight. Never replace that newer state
        // with a stale snapshot from another device.
        const latestLocalRecords = await getAllPlantRecords();
        const reconciledPlants = mergeCloudSnapshotWithLocalRecords(
          remote.plants,
          latestLocalRecords,
        );
        logGardenSync("garden.pull.reconciled", {
          latestLocalPlantCount: latestLocalRecords.length,
          reconciledPlantCount: reconciledPlants.length,
          localOnlyPlantCount: reconciledPlants.filter(plant => !remote.plants.some(remotePlant => remotePlant.id === plant.id)).length,
        });
        const persistedPlants = await replaceAllPlantRecords(reconciledPlants);

        setPlants(
          persistedPlants.filter(plant => plant.deletedAt === null),
        );

        logGardenSync("garden.pull.records-persisted", {
          persistedPlantCount: persistedPlants.length,
          visiblePlantCount: persistedPlants.filter(plant => plant.deletedAt === null).length,
        });
        await downloadMissingPhotos(persistedPlants);
        logGardenSync("garden.pull.photos-download-completed");
        logGardenSync("garden.pull.operation-completed", { durationMs: Date.now() - operationStartedAt });

        setLastSyncedAt(remote.syncedAt);
        setSyncStatus("synced");

        return { ok: true, syncedAt: remote.syncedAt };
      } catch (error) {
        const message = errorMessage(error);
        logGardenSync("garden.pull.operation-failed", {
          durationMs: Date.now() - operationStartedAt,
          error: message,
        }, "error");
        logGardenSync("garden.pull.apply-failed", { error: message }, "error");
        setSyncStatus("error");
        setSyncError(message);
        return { ok: false, error: message };
      }
    },
    [],
  );

  return {
    plants,

    ...noteActions,

    isLoading,

    storageError,

    syncStatus,
    syncError,
    lastSyncedAt,

    localChangeVersion,

    reload,

    clearGarden,

    syncWithCloud,
    refreshFromCloud,

    ...plantActions,

    replacePlants,
    importBackup,

    waterPlant:
      (id: string) =>
        addHistoryEntry(
          id,
          "wateringHistory",
        ),

    mistPlant:
      (id: string) =>
        addHistoryEntry(
          id,
          "mistingHistory",
        ),

    fertilizePlant:
      (id: string) =>
        addHistoryEntry(
          id,
          "fertilizingHistory",
        ),






  };
}
