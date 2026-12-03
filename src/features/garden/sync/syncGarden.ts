import { logGardenSync } from "./syncLogger";
import type {
  UserPlant,
} from "../types";

import {
  mergeSyncedPlant,
} from "../model/careSyncMerge";

import {
  syncPlantsWithCloud,
  type CloudSyncResult,
} from "./syncRepository";

import {
  syncPhotos,
} from "./photos/syncPhotos";
import { getPhotoMembershipDiagnostics } from "./photos/photoSyncApi";

import {
  findDuplicatePhotoReferences,
  findUnconfirmedPhotoReferences,
} from "../model/photoSyncIntegrity";

/**
 * Выполняет полную сетевую синхронизацию.
 *
 * Важно: ответ сервера не становится автоматически единственным
 * источником истины для текущего устройства. После обмена мы ещё раз
 * объединяем серверный результат с исходным локальным snapshot.
 *
 * Это защищает только что добавленные локальные фотографии от потери,
 * если сервер вернул snapshot без них или если сетевой ответ был получен
 * из более старого состояния.
 */
export async function syncGarden(
  localPlants: UserPlant[],
): Promise<CloudSyncResult> {
  logGardenSync("reconcile.started", { localPlantCount: localPlants.length });
  const plantResult =
    await syncPlantsWithCloud(
      localPlants,
    );
  logGardenSync("reconcile.first-server-snapshot", {
    serverPlantCount: plantResult.plants.length,
    localPlantCount: localPlants.length,
  });

  const localById =
    new Map(
      localPlants.map(
        plant => [plant.id, plant],
      ),
    );

  const mergedById =
    new Map<string, UserPlant>();

  for (const remotePlant of plantResult.plants) {
    const localPlant =
      localById.get(remotePlant.id);

    mergedById.set(
      remotePlant.id,
      localPlant
        ? mergeSyncedPlant(
            localPlant,
            remotePlant,
          )
        : remotePlant,
    );
  }

  /*
   * Local-only records must also participate in the photo sync. This is
   * especially important for a photo added immediately before sync: the
   * local Blob already exists even if the cloud response does not yet contain
   * its metadata.
   */
  for (const localPlant of localPlants) {
    if (!mergedById.has(localPlant.id)) {
      mergedById.set(
        localPlant.id,
        localPlant,
      );
    }
  }

  const mergedPlants = [
    ...mergedById.values(),
  ];

  const duplicateReferences = findDuplicatePhotoReferences(mergedPlants);
  if (duplicateReferences.length > 0) {
    logGardenSync("reconcile.duplicate-photo-references", {
      duplicateReferenceCount: duplicateReferences.length,
    }, "error");
    const details = duplicateReferences
      .map(item => `${item.photoId} (растения ${item.plantIds.join(", ")})`)
      .join("; ");
    throw new Error(
      `Обнаружены повторяющиеся ID фотографий в разных растениях: ${details}. Загрузка остановлена, чтобы не перепривязать фотографии автоматически.`,
    );
  }

  /*
   * Persist the merged gallery metadata before uploading any binary photo.
   * The first sync may have ignored an older local plant snapshot due to the
   * server's Last Write Wins guard. Gallery merging can preserve local photo
   * IDs that were therefore never acknowledged by the server; uploading
   * before this second metadata pass causes a predictable HTTP 409.
   */
  logGardenSync("reconcile.gallery-metadata-push-started", {
    mergedPlantCount: mergedPlants.length,
    referencedPhotoCount: mergedPlants.reduce((count, plant) => count + (plant.photoIds?.length ?? (plant.photoId ? 1 : 0)), 0),
  });
  const galleryResult = await syncPlantsWithCloud(mergedPlants);
  const unconfirmed = findUnconfirmedPhotoReferences(
    mergedPlants,
    galleryResult.plants,
  );

  if (unconfirmed.length > 0) {
    logGardenSync("reconcile.photo-membership-unconfirmed", {
      unconfirmedReferenceCount: unconfirmed.length,
      serverPlantCount: galleryResult.plants.length,
    }, "error");
    let diagnosis = "";
    try {
      const issues = await getPhotoMembershipDiagnostics(unconfirmed);
      const issueByPair = new Map(
        issues.map(issue => [`${issue.plantId}:${issue.photoId}`, issue.status]),
      );
      const statusCounts = issues.reduce<Record<string, number>>((counts, issue) => {
        counts[issue.status] = (counts[issue.status] ?? 0) + 1;
        return counts;
      }, {});
      logGardenSync("reconcile.photo-diagnostics-completed", {
        diagnosedReferenceCount: issues.length,
        statusCounts: JSON.stringify(statusCounts),
      }, "warn");
      const labels: Record<string, string> = {
        missing_plant: "растения нет в облаке",
        deleted_plant: "растение удалено на сервере",
        deleted_photo_reference: "ID фотографии находится в tombstone",
        missing_plant_reference: "в записи растения нет ссылки на фотографию",
        missing_photo_row: "в облаке нет записи фотографии",
        wrong_plant: "фотография закреплена за другим растением",
        deleted_photo_row: "запись фотографии удалена",
        missing_photo_blob: "метаданные есть, бинарный файл отсутствует или повреждён",
        duplicate_reference: "ID фотографии повторно используется несколькими растениями",
      };
      const diagnosed = unconfirmed.map(item => {
        const status = issueByPair.get(`${item.plantId}:${item.photoId}`);
        return status
          ? `${item.photoId}: ${labels[status] ?? status}`
          : `${item.photoId}: серверная запись не подтвердила эту связь`;
      });
      diagnosis = ` Диагностика сервера: ${diagnosed.join("; ")}.`;
    } catch (error) {
      diagnosis = ` Дополнительная диагностика сервера недоступна: ${error instanceof Error ? error.message : "неизвестная ошибка"}.`;
    }

    const details = unconfirmed
      .map(item => `${item.photoId} (растение ${item.plantId})`)
      .join(", ");
    throw new Error(
      `Сервер не подтвердил привязку ${unconfirmed.length} фотографий к растениям: ${details}.${diagnosis} Бинарная загрузка остановлена, чтобы избежать HTTP 409.`,
    );
  }

  // The second metadata exchange is authoritative for the gallery
  // after concurrent device changes. Use its persisted snapshot for both
  // binary transfer and the result applied to IndexedDB.
  const confirmedPlants = galleryResult.plants;

  logGardenSync("reconcile.photo-membership-confirmed", {
    confirmedPlantCount: confirmedPlants.length,
    photoReferenceCount: confirmedPlants.reduce((count, plant) => count + (plant.photoIds?.length ?? (plant.photoId ? 1 : 0)), 0),
  });
  await syncPhotos(
    confirmedPlants,
  );
  logGardenSync("reconcile.completed", { confirmedPlantCount: confirmedPlants.length });

  return {
    plants: confirmedPlants,
    syncedAt:
      galleryResult.syncedAt,
  };
}
