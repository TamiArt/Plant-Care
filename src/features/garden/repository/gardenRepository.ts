import type {
  PlantPhoto,
  UserPlant,
} from "../types";

import {
  getGardenDb,
} from "./gardenDb";
import { getPlantPhotoIds } from "../model/photos";
import { mergeSyncedPlant } from "../model/careSyncMerge";

export interface SavePlantPhotoInput {
  id: string;
  plantId: string;
  blob: Blob;
  mimeType: string;
  width: number;
  height: number;
}

function isValidIsoDate(
  value: unknown,
): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    Number.isFinite(
      Date.parse(value),
    )
  );
}

function normalizePlantRecord(
  plant: UserPlant,
): UserPlant {
  const value =
    plant as UserPlant & {
      photo?: unknown;
    };

  const {
    photo: _legacyPhoto,
    ...withoutLegacyPhoto
  } = value;

  const fallback =
    new Date().toISOString();

  const addedAt =
    typeof withoutLegacyPhoto
      .addedAt === "string"
      ? withoutLegacyPhoto
          .addedAt
      : fallback.slice(0, 10);

  const createdAt =
    isValidIsoDate(
      withoutLegacyPhoto
        .createdAt,
    )
      ? withoutLegacyPhoto
          .createdAt
      : /^\d{4}-\d{2}-\d{2}$/.test(
            addedAt,
          )
        ? `${addedAt}T00:00:00.000Z`
        : fallback;

  return {
    ...withoutLegacyPhoto,

    photoId:
      typeof withoutLegacyPhoto
        .photoId === "string"
        ? withoutLegacyPhoto
            .photoId
        : null,

    photoIds: getPlantPhotoIds({
      photoId: typeof withoutLegacyPhoto.photoId === "string" ? withoutLegacyPhoto.photoId : null,
      photoIds: Array.isArray(withoutLegacyPhoto.photoIds)
        ? withoutLegacyPhoto.photoIds.filter((id): id is string => typeof id === "string")
        : undefined,
      deletedPhotoIds: Array.isArray(withoutLegacyPhoto.deletedPhotoIds)
        ? withoutLegacyPhoto.deletedPhotoIds.filter(
            (id): id is string => typeof id === "string",
          )
        : undefined,
    }),
      deletedPhotoIds: Array.isArray(withoutLegacyPhoto.deletedPhotoIds)
        ? [
            ...new Set(
              withoutLegacyPhoto.deletedPhotoIds.filter(
                (id): id is string => typeof id === "string",
              ),
            ),
          ]
        : [],

    createdAt,

    updatedAt:
      isValidIsoDate(
        withoutLegacyPhoto
          .updatedAt,
      )
        ? withoutLegacyPhoto
            .updatedAt
        : fallback,

    deletedAt:
      isValidIsoDate(
        withoutLegacyPhoto
          .deletedAt,
      )
        ? withoutLegacyPhoto
            .deletedAt
        : null,
  };
}

export async function savePlantPhotoGallery(
  plant: UserPlant,
  newPhotos: SavePlantPhotoInput[],
  removedPhotoIds: string[],
): Promise<void> {
  const database = await getGardenDb();
  const transaction = database.transaction(["plants", "photos"], "readwrite");
  const plantStore = transaction.objectStore("plants");
  const photoStore = transaction.objectStore("photos");

  for (const photoId of removedPhotoIds) await photoStore.delete(photoId);
  for (const photo of newPhotos) {
    await photoStore.put({ ...photo, createdAt: new Date().toISOString() });
  }
  await plantStore.put(normalizePlantRecord(plant));
  await transaction.done;
}

/**
 * Только активные растения.
 *
 * Используется UI.
 */
export async function getAllPlants():
  Promise<UserPlant[]> {
  const records =
    await getAllPlantRecords();

  return records.filter(
    plant =>
      plant.deletedAt ===
      null,
  );
}

/**
 * Все записи, включая tombstones.
 *
 * Используется синхронизацией.
 */
export async function getAllPlantRecords():
  Promise<UserPlant[]> {
  const database =
    await getGardenDb();

  const plants =
    await database.getAll(
      "plants",
    );

  return plants.map(
    normalizePlantRecord,
  );
}

export async function getPlant(
  plantId: string,
): Promise<
  UserPlant | undefined
> {
  const database =
    await getGardenDb();

  const plant =
    await database.get(
      "plants",
      plantId,
    );

  return plant
    ? normalizePlantRecord(
        plant,
      )
    : undefined;
}

export async function getPlantPhoto(
  photoId: string,
): Promise<
  PlantPhoto | undefined
> {
  const database =
    await getGardenDb();

  return database.get(
    "photos",
    photoId,
  );
}

export async function getAllPlantPhotos():
  Promise<PlantPhoto[]> {
  const database =
    await getGardenDb();

  return database.getAll(
    "photos",
  );
}

/** Atomically restores plant metadata and photo Blobs from a validated backup. */
export async function importGardenBackup(
  plants: UserPlant[],
  photos: PlantPhoto[],
  mode: "replace" | "merge",
  photosComplete: boolean,
): Promise<{ importedPlantCount: number; importedPhotoCount: number }> {
  const database = await getGardenDb();
  const transaction = database.transaction(["plants", "photos"], "readwrite");
  const plantStore = transaction.objectStore("plants");
  const photoStore = transaction.objectStore("photos");

  try {
    const existingPlants = await plantStore.getAll();
    const existingPhotos = await photoStore.getAll();
    const existingPhotoById = new Map(existingPhotos.map(photo => [photo.id, photo]));

    for (const photo of photos) {
      if (!(photo.blob instanceof Blob) || photo.blob.size <= 0) {
        throw new Error("Резервная копия содержит пустой или повреждённый Blob фотографии " + photo.id + ".");
      }
      if (typeof photo.plantId !== "string" || !photo.plantId) {
        throw new Error("Резервная копия содержит фотографию без корректного plantId.");
      }
      const existing = existingPhotoById.get(photo.id);
      if (existing && existing.plantId !== photo.plantId) {
        throw new Error("Конфликт ID фотографии " + photo.id + ": она уже принадлежит другому растению. Импорт отменён без перезаписи данных.");
      }
    }

    let importedPlantCount = 0;
    let importedPhotoCount = 0;
    if (mode === "replace") {
      await plantStore.clear();
      // Only a v4 complete archive may replace the entire local photo store.
      // Legacy v1/v2 JSON files never contained Blob data.
      // Older/incomplete archives must preserve every existing Blob.
      if (photosComplete) await photoStore.clear();
      for (const plant of plants) {
        await plantStore.put(normalizePlantRecord(plant));
        importedPlantCount += 1;
      }
      const activeGalleryPhotoIds = new Set(
        (await plantStore.getAll())
          .filter(plant => plant.deletedAt === null)
          .flatMap(plant => getPlantPhotoIds(plant)),
      );
      for (const photo of photos) {
        if (!activeGalleryPhotoIds.has(photo.id)) continue;
        // When the archive is incomplete, never overwrite an existing local
        // Blob with an older snapshot that cannot prove photo-store completeness.
        if (!photosComplete && existingPhotoById.has(photo.id)) continue;
        await photoStore.put(photo);
        importedPhotoCount += 1;
      }
    } else {
      for (const plant of plants) {
        const existing = existingPlants.find(item => item.id === plant.id);
        if (!existing) {
          importedPlantCount += 1;
          await plantStore.put(normalizePlantRecord(plant));
        } else {
          // Merge duplicate IDs instead of silently ignoring the archive.
          // Histories/gallery/tombstones are reconciled independently from LWW fields.
          await plantStore.put(normalizePlantRecord(mergeSyncedPlant(existing, plant)));
        }
      }
      const activeGalleryPhotoIds = new Set(
        (await plantStore.getAll())
          .filter(plant => plant.deletedAt === null)
          .flatMap(plant => getPlantPhotoIds(plant)),
      );
      for (const photo of photos) {
        if (!activeGalleryPhotoIds.has(photo.id)) continue;
        const existing = existingPhotoById.get(photo.id);
        if (!existing) {
          await photoStore.put(photo);
          importedPhotoCount += 1;
          continue;
        }

        // Preserve a valid local Blob unless the archive carries a newer
        // photo record. A damaged local Blob can always be repaired by the
        // validated complete archive, even if its timestamp is older.
        const existingBlobIsValid = existing.blob instanceof Blob && existing.blob.size > 0;
        const incomingIsNewer = photo.createdAt > existing.createdAt;
        if (!existingBlobIsValid || incomingIsNewer) {
          await photoStore.put(photo);
          importedPhotoCount += 1;
        }
      }
    }

    if (photosComplete) {
      // A complete archive defines the full active gallery photo set.
      // Remove stale/orphaned Blobs left by earlier imports or local deletions.
      const restoredPlants = await plantStore.getAll();
      const referencedPhotoIds = new Set(
        restoredPlants
          .filter(plant => plant.deletedAt === null)
          .flatMap(plant => getPlantPhotoIds(plant)),
      );
      const storedPhotos = await photoStore.getAll();
      for (const photo of storedPhotos) {
        if (!referencedPhotoIds.has(photo.id)) {
          await photoStore.delete(photo.id);
        }
      }
    }

    await transaction.done;
    return { importedPlantCount, importedPhotoCount };
  } catch (error) {
    try { transaction.abort(); } catch { /* transaction may already be inactive */ }
    throw error;
  }
}

export async function savePlant(
  plant: UserPlant,
  newPhoto?:
    | SavePlantPhotoInput
    | null,
  previousPhotoId?:
    | string
    | null,
): Promise<void> {
  const database =
    await getGardenDb();

  const transaction =
    database.transaction(
      [
        "plants",
        "photos",
      ],
      "readwrite",
    );

  const plantStore =
    transaction.objectStore(
      "plants",
    );

  const photoStore =
    transaction.objectStore(
      "photos",
    );

  if (
    previousPhotoId &&
    previousPhotoId !==
      newPhoto?.id
  ) {
    await photoStore.delete(
      previousPhotoId,
    );
  }

  if (newPhoto) {
    await photoStore.put({
      ...newPhoto,

      createdAt:
        new Date()
          .toISOString(),
    });
  }

  await plantStore.put(
    normalizePlantRecord(
      plant,
    ),
  );

  await transaction.done;
}

/**
 * Soft delete растения.
 *
 * Сам объект остаётся в IndexedDB
 * для передачи tombstone на другие
 * устройства.
 *
 * Локальный Blob фотографии можно
 * удалить сразу, потому что растение
 * пользователь уже удалил.
 */
export async function softDeletePlant(
  plant: UserPlant,
): Promise<void> {
  const database =
    await getGardenDb();

  const transaction =
    database.transaction(
      [
        "plants",
        "photos",
      ],
      "readwrite",
    );

  const plantStore =
    transaction.objectStore(
      "plants",
    );

  const photoStore =
    transaction.objectStore(
      "photos",
    );

  await plantStore.put(
    normalizePlantRecord(
      plant,
    ),
  );

  const photoIds =
    await photoStore
      .index("by-plant")
      .getAllKeys(
        plant.id,
      );

  for (
    const photoId
    of photoIds
  ) {
    await photoStore.delete(
      photoId,
    );
  }

  await transaction.done;
}

/**
 * Заменяет только набор растений.
 *
 * Используется импортом резервной копии.
 */
export async function replacePlants(
  plants: UserPlant[],
): Promise<void> {
  const database =
    await getGardenDb();

  const transaction =
    database.transaction(
      "plants",
      "readwrite",
    );

  const plantStore =
    transaction.objectStore(
      "plants",
    );

  await plantStore.clear();

  for (const plant of plants) {
    await plantStore.put(
      normalizePlantRecord(
        plant,
      ),
    );
  }

  await transaction.done;
}

/**
 * Resolves the server snapshot against the latest IndexedDB snapshot.
 * Local records created or changed while the network request was running
 * remain part of the returned UI state; remote-only records are added.
 */
export function resolveSyncedPlantRecords(
  currentRecords: UserPlant[],
  syncedPlants: UserPlant[],
): UserPlant[] {
  const currentById = new Map(
    currentRecords.map(plant => [plant.id, plant]),
  );

  const resolved = syncedPlants.map(plant => {
    const local = currentById.get(plant.id);
    return normalizePlantRecord(
      local ? mergeSyncedPlant(local, plant) : plant,
    );
  });

  const syncedIds = new Set(syncedPlants.map(plant => plant.id));
  for (const local of currentRecords) {
    if (!syncedIds.has(local.id)) {
      resolved.push(normalizePlantRecord(local));
    }
  }

  return resolved;
}

/**
 * Применяет серверный результат синхронизации.
 *
 * В той же readwrite-транзакции сначала читается
 * актуальная локальная запись. Поэтому полив,
 * сохранённый во время сетевого запроса, объединяется
 * с ответом сервера, а не стирается старым snapshot.
 */
export async function replaceAllPlantRecords(
  plants: UserPlant[],
): Promise<UserPlant[]> {
  const database = await getGardenDb();
  const transaction = database.transaction("plants", "readwrite");
  const plantStore = transaction.objectStore("plants");

  // Read inside the same readwrite transaction so writes completed while
  // the network request was in flight are included in the resolved snapshot.
  const currentRecords = (await plantStore.getAll()).map(normalizePlantRecord);
  const resolved = resolveSyncedPlantRecords(currentRecords, plants);

  await plantStore.clear();
  for (const plant of resolved) {
    await plantStore.put(plant);
  }

  await transaction.done;
  return resolved;
}

/**
 * Удаляет данные сада только с текущего устройства.
 *
 * Используется после выхода из аккаунта. Облачные записи при этом не
 * изменяются: пользователь снова получит их после следующего входа и sync.
 */
export async function clearLocalGarden(): Promise<void> {
  const database = await getGardenDb();
  const transaction = database.transaction(
    ["plants", "photos", "meta"],
    "readwrite",
  );

  await Promise.all([
    transaction.objectStore("plants").clear(),
    transaction.objectStore("photos").clear(),
    transaction.objectStore("meta").clear(),
  ]);

  await transaction.done;
}

export async function getMetaValue<T>(
  key: string,
): Promise<T | undefined> {
  const database =
    await getGardenDb();

  const record =
    await database.get(
      "meta",
      key,
    );

  return record?.value as
    | T
    | undefined;
}

export async function setMetaValue(
  key: string,
  value: unknown,
): Promise<void> {
  const database =
    await getGardenDb();

  await database.put(
    "meta",
    {
      key,
      value,
    },
  );
}

export async function saveDownloadedPhoto(
  photo: PlantPhoto,
): Promise<void> {
  const database =
    await getGardenDb();

  await database.put(
    "photos",
    photo,
  );
}
