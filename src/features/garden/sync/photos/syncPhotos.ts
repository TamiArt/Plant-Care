import { logGardenSync } from "../syncLogger";
import type {
  UserPlant,
} from "../../types";

import {
  getAllPlantPhotos,
  getPlantPhoto,
  saveDownloadedPhoto,
} from "../../repository/gardenRepository";

import {
  compressPhotoForCloud,
} from "../../services/compressPhotoForCloud";
import { getPlantPhotoIds } from "../../model/photos";
import {
  findMissingOrInvalidPlantPhotoIds,
} from "../../model/photoSyncIntegrity";

import {
  downloadPhotoFromCloud,
  PhotoRateLimitError,
  uploadPhotoToCloud,
} from "./photoSyncApi";

/**
 * Отправляет только локальные фотографии,
 * которые относятся к текущей
 * авторитетной версии растения.
 */
export async function uploadLocalPhotos(
  plants: UserPlant[],
): Promise<void> {
  const photos = await getAllPlantPhotos();
  logGardenSync("photo.upload-batch.started", {
    localPhotoCount: photos.length,
    activePlantCount: plants.filter(plant => plant.deletedAt === null).length,
  });

  const plantsByPhotoId =
    new Map<string, UserPlant>();

  for (const plant of plants) {
    if (plant.deletedAt === null) {
      for (const photoId of getPlantPhotoIds(plant)) {
        plantsByPhotoId.set(
          photoId,
          plant,
        );
      }
    }
  }

  const errors: Error[] = [];

  for (const photo of photos) {
    const plant =
      plantsByPhotoId.get(photo.id);

    if (!plant || photo.plantId !== plant.id) {
      logGardenSync("photo.upload-skipped", {
        photoId: photo.id,
        localPlantId: photo.plantId,
        referencedPlantId: plant?.id ?? null,
        reason: !plant ? "no-active-plant-reference" : "local-photo-plant-mismatch",
      }, "warn");
      continue;
    }

    if (!(photo.blob instanceof Blob) || photo.blob.size <= 0) {
      logGardenSync("photo.upload-skipped.invalid-local-blob", {
        photoId: photo.id,
        plantId: plant.id,
        blobBytes: photo.blob instanceof Blob ? photo.blob.size : null,
        reason: "empty-or-unreadable-local-blob",
      }, "warn");
      continue;
    }

    logGardenSync("photo.upload-item.started", {
      photoId: photo.id,
      plantId: plant.id,
      blobBytes: photo.blob.size,
      mimeType: photo.mimeType,
    });
    try {
      const compressed =
        await compressPhotoForCloud({
          blob: photo.blob,
          width: photo.width,
          height: photo.height,
          mimeType:
            photo.mimeType === "image/jpeg"
              ? "image/jpeg"
              : "image/webp",
        });

      await uploadPhotoToCloud(
        {
          ...photo,
          blob: compressed.blob,
          width: compressed.width,
          height: compressed.height,
          mimeType: compressed.mimeType,
        },
        photo.createdAt,
      );
    } catch (error) {
      logGardenSync("photo.upload-item.failed", {
        photoId: photo.id,
        plantId: plant.id,
        error: error instanceof Error ? error.message : "unknown",
      }, "error");
      errors.push(error instanceof Error ? error : new Error("Не удалось синхронизировать фотографию."));
      if (error instanceof PhotoRateLimitError) break;
    }
  }

  /*
   * Ordinary photo failures do not prevent the remaining photos from being
   * attempted. A 429 is different: stop the batch immediately so the client
   * does not keep hammering an API that has explicitly rate-limited it.
   * The sync still fails, so local metadata is never replaced prematurely.
   */
  logGardenSync(errors.length ? "photo.upload-batch.failed" : "photo.upload-batch.completed", {
    attemptedPhotoCount: photos.filter(photo => plants.some(plant => plant.deletedAt === null && getPlantPhotoIds(plant).includes(photo.id) && photo.plantId === plant.id && photo.blob instanceof Blob && photo.blob.size > 0)).length,
    localPhotoCount: photos.length,
    failedPhotoCount: errors.length,
  }, errors.length ? "error" : "info");
  if (errors.length > 0) {
    throw new Error(
      `Не удалось синхронизировать ${errors.length} фотографий: ${errors
        .map(error => error.message)
        .join("; ")}`,
    );
  }
}

/**
 * Загружает из облака фотографии,
 * которых нет на текущем устройстве.
 */
export async function downloadMissingPhotos(
  plants: UserPlant[],
): Promise<void> {
  const errors: Error[] = [];
  let missingRemotePhotoCount = 0;
  let downloadedPhotoCount = 0;
  let rateLimitReached = false;
  logGardenSync("photo.download-batch.started", {
    activePlantCount: plants.filter(plant => plant.deletedAt === null).length,
  });

  for (const plant of plants) {
    if (rateLimitReached) break;
    if (plant.deletedAt !== null) {
      continue;
    }

    for (const photoId of getPlantPhotoIds(plant)) {
      if (rateLimitReached) break;
      const existing =
        await getPlantPhoto(photoId);

      if (existing && existing.plantId !== plant.id) {
        logGardenSync("photo.local-ownership-mismatch", {}, "error");
        errors.push(
          new Error(
            `Фотография ${photoId} принадлежит другому растению.`,
          ),
        );
        continue;
      }

      if (existing && existing.blob instanceof Blob && existing.blob.size > 0) {
        continue;
      }

      if (existing) {
        logGardenSync("photo.local-blob-invalid-download-recovery", {
          reason: "metadata-exists-but-blob-empty-or-unreadable",
        }, "warn");
      }

      try {
        const remote =
          await downloadPhotoFromCloud(
            photoId,
          );

        if (!remote) {
          throw new Error(
            `Фотография ${photoId} отсутствует в облаке.`,
          );
        }

        await saveDownloadedPhoto({
          id: photoId,
          plantId: plant.id,
          blob: remote.blob,
          mimeType: remote.mimeType,
          width: remote.width,
          height: remote.height,
          createdAt: remote.updatedAt,
        });
        downloadedPhotoCount += 1;
      } catch (error) {
        if (error instanceof Error && error.message.includes("отсутствует в облаке")) {
          missingRemotePhotoCount += 1;
        }
        if (error instanceof PhotoRateLimitError) rateLimitReached = true;
        errors.push(
          error instanceof Error
            ? error
            : new Error("Не удалось скачать фотографию."),
        );
      }
    }
  }

  logGardenSync(errors.length ? "photo.download-batch.failed" : "photo.download-batch.completed", {
    downloadedPhotoCount,
    failedPhotoCount: errors.length,
    missingRemotePhotoCount,
  }, errors.length ? "error" : "info");
  if (errors.length > 0) {
    throw new Error(
      `Не удалось скачать ${errors.length} фотографий: ${errors
        .map(error => error.message)
        .join("; ")}`,
    );
  }

  /*
   * Sync is considered successful only when every photo referenced by the
   * merged plant metadata is physically present in IndexedDB. This prevents
   * a metadata-only sync from making the gallery appear empty later.
   */
  const localPhotos =
    await getAllPlantPhotos();
  const missingPhotoIds = findMissingOrInvalidPlantPhotoIds(
    plants,
    localPhotos,
  );

  if (missingPhotoIds.length > 0) {
    logGardenSync("photo.local-integrity-check.failed", {
      missingLocalPhotoCount: missingPhotoIds.length,
    }, "error");
    throw new Error(
      `Синхронизация не подтверждена: ${missingPhotoIds.length} фотографий отсутствуют, имеют пустой Blob или связаны не с тем растением. ID: ${missingPhotoIds.join(", ")}.`,
    );
  }
}

/**
 * Полная синхронизация Blob-фотографий.
 *
 * Порядок важен:
 *
 * 1. отправляем имеющиеся локальные;
 * 2. скачиваем недостающие.
 */
export async function syncPhotos(plants: UserPlant[]): Promise<void> {
  logGardenSync("photo.sync.started", { plantCount: plants.length });
  const startedAt = Date.now();
  await uploadLocalPhotos(plants);
  await downloadMissingPhotos(plants);
  logGardenSync("photo.sync.completed", { durationMs: Date.now() - startedAt });
}
