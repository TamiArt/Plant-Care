import {
  normalizeSupplementalLight,
} from "../garden/model/carePreferences";
import { getPlantPhotoIds } from "../garden/model/photos";
import { mergeSyncedPlant } from "../garden/model/careSyncMerge";
import { getLastWateredDate, getWateringStatus } from "../garden/model/watering";
import type {
  PlantLocation,
  PlantPhoto,
  UserPlant,
} from "../garden/types";

export const BACKUP_VERSION =
  5 as const;

const PHOTO_BASE64_CHUNK_SIZE = 120;
export const MAX_BACKUP_FILE_BYTES = 100 * 1024 * 1024;

export function validateBackupFileSize(byteLength: number): void {
  if (!Number.isFinite(byteLength) || byteLength < 0 || byteLength > MAX_BACKUP_FILE_BYTES) {
    throw new Error("Резервная копия превышает безопасный лимит 100 МБ и не сможет быть импортирована приложением.");
  }
}

export type BackupTab =
  | "home"
  | "garden"
  | "catalog"
  | "checklist"
  | "notes"
  | "add";

export interface PlantCareSettings {
  lastActiveTab: BackupTab;
}

export const DEFAULT_SETTINGS:
  PlantCareSettings = {
    lastActiveTab: "home",
  };

export interface BackupGlobalNote {
  id: string;
  date: string;
  content: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface BackupPhoto {
  id: string;
  plantId: string;
  mimeType: string;
  width: number;
  height: number;
  createdAt: string;
  byteLength: number;
  dataBase64: string;
}

export interface WateringBackupSnapshot {
  plantId: string;
  lastWateredDate: string | null;
  intervalDays: number;
  statusAtExport: string;
  statusColor: "green" | "yellow" | "red" | "gray";
  daysUntil: number;
  calculatedAt: string;
}

export interface PlantCareBackup {
  app: "plantcare";
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  settings: PlantCareSettings;
  plants: UserPlant[];
  photos: BackupPhoto[];
  photosIncluded: boolean;
  /** True when every photo referenced by an active plant gallery was exported. */
  photosComplete: boolean;
  wateringSnapshots: WateringBackupSnapshot[];
  globalNotes?: BackupGlobalNote[];
}

interface LegacyBackup {
  version: 1;
  exportedAt?: string;
  plants: unknown[];
}

export interface BackupParseResult {
  backup: PlantCareBackup | null;
  error?: string;
  migratedFrom?: number;
}

export function mergeBackupPlants(
  current: UserPlant[],
  incoming: UserPlant[],
): {
  plants: UserPlant[];
  addedCount: number;
} {
  const mergedById = new Map(current.map(plant => [plant.id, plant]));
  let addedCount = 0;

  for (const incomingPlant of incoming) {
    const existing = mergedById.get(incomingPlant.id);
    if (existing) {
      mergedById.set(
        incomingPlant.id,
        mergeSyncedPlant(existing, incomingPlant),
      );
    } else {
      mergedById.set(incomingPlant.id, incomingPlant);
      addedCount += 1;
    }
  }

  return {
    plants: [...mergedById.values()],
    addedCount,
  };
}

function isRecord(
  value: unknown,
): value is Record<string, unknown> {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    !Array.isArray(value)
  );
}

function stringArray(
  value: unknown,
): string[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is string =>
          typeof item === "string",
      )
    : [];
}

function migratePlant(
  value: unknown,
): UserPlant | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.nickname !== "string"
  ) {
    return null;
  }

  const location: PlantLocation =
    value.location === "outdoor"
      ? "outdoor"
      : "home";
  const addedAt =
    typeof value.addedAt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.addedAt)
      ? value.addedAt
      : new Date().toISOString().slice(0, 10);
  const createdAt =
    typeof value.createdAt === "string" && Number.isFinite(Date.parse(value.createdAt))
      ? value.createdAt
      : addedAt + "T00:00:00.000Z";
  const updatedAt =
    typeof value.updatedAt === "string" && Number.isFinite(Date.parse(value.updatedAt))
      ? value.updatedAt
      : createdAt;
  const deletedAt =
    typeof value.deletedAt === "string" && Number.isFinite(Date.parse(value.deletedAt))
      ? value.deletedAt
      : null;
  const deletedPhotoIds = [...new Set(stringArray(value.deletedPhotoIds))];
  const primaryPhotoId =
    typeof value.photoId === "string" ? value.photoId : null;
  const photoIds = [...new Set([
    ...(primaryPhotoId ? [primaryPhotoId] : []),
    ...stringArray(value.photoIds),
  ])].filter(id => !deletedPhotoIds.includes(id)).slice(0, 3);
  const photoId =
    primaryPhotoId && photoIds.includes(primaryPhotoId)
      ? primaryPhotoId
      : photoIds[0] ?? null;

  return {
    ...value,
    id: value.id,
    photoId,
    photoIds,
    deletedPhotoIds,
    createdAt,
    updatedAt,
    deletedAt,
    catalogId:
      typeof value.catalogId ===
      "string"
        ? value.catalogId
        : null,
    nickname: value.nickname,
    photo:
      typeof value.photo === "string"
        ? value.photo
        : null,
    wateringInterval:
      typeof value.wateringInterval ===
      "number"
        ? value.wateringInterval
        : 7,
    wateringHistory:
      stringArray(
        value.wateringHistory,
      ),
    ...(typeof value.mistingEnabled ===
      "boolean"
      ? {
          mistingEnabled:
            value.mistingEnabled,
        }
      : {}),
    mistingHistory:
      stringArray(
        value.mistingHistory,
      ),
    fertilizingInterval:
      typeof value.fertilizingInterval ===
      "number"
        ? value.fertilizingInterval
        : 30,
    fertilizingHistory:
      stringArray(
        value.fertilizingHistory,
      ),
    ...(value.supplementalLight !==
    undefined
      ? {
          supplementalLight:
            normalizeSupplementalLight(
              value.supplementalLight,
            ),
        }
      : {}),
    addedAt,
    location,
    notes:
      Array.isArray(value.notes)
        ? value.notes as
            UserPlant["notes"]
        : [],
    reminders:
      Array.isArray(value.reminders)
        ? value.reminders as
            UserPlant["reminders"]
        : [],
  } as UserPlant;
}

function normalizeSettings(
  value: unknown,
): PlantCareSettings {
  if (!isRecord(value)) {
    return {
      ...DEFAULT_SETTINGS,
    };
  }

  const tabs: BackupTab[] = [
    "home",
    "garden",
    "catalog",
    "checklist",
    "notes",
    "add",
  ];

  return {
    lastActiveTab:
      tabs.includes(
        value.lastActiveTab as
          BackupTab,
      )
        ? value.lastActiveTab as
            BackupTab
        : "home",
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export async function createFullBackup(
  plants: UserPlant[],
  settings: PlantCareSettings = DEFAULT_SETTINGS,
  globalNotes: BackupGlobalNote[] = [],
  photos: PlantPhoto[] = [],
): Promise<PlantCareBackup> {
  const activePlants = plants.filter(plant => plant.deletedAt === null);
  const photoById = new Map(photos.map(photo => [photo.id, photo]));
  const references = activePlants.flatMap(plant =>
    [...new Set(getPlantPhotoIds(plant))].map(photoId => ({ plant, photoId })),
  );

  // A complete backup contains only photos that are currently visible in
  // active plants' galleries. Orphaned and deleted photos are not retained.
  const photosToExport = references.map(({ plant, photoId }) => {
    const photo = photoById.get(photoId);
    if (!photo || photo.plantId !== plant.id) {
      throw new Error("Не найдена локальная фотография " + photoId + " растения " + plant.id + ". Полная резервная копия не создана.");
    }
    if (!(photo.blob instanceof Blob) || photo.blob.size <= 0) {
      throw new Error("Фотография " + photo.id + " не содержит корректный Blob. Полная резервная копия не создана.");
    }
    return photo;
  });
  const seenPhotoIds = new Set<string>();
  for (const photo of photosToExport) {
    if (!photo.id || !photo.plantId || seenPhotoIds.has(photo.id)) {
      throw new Error("В локальном архиве обнаружен пустой или повторяющийся ID фотографии.");
    }
    seenPhotoIds.add(photo.id);
  }

  // Estimate the final JSON size before materializing Base64 copies of every
  // Blob. Base64 plus chunk/JSON overhead can be substantially larger than
  // the binary data and otherwise exhaust mobile browser memory before the
  // final 100 MiB download guard runs.
  const encoder = new TextEncoder();
  const estimatedAt = new Date().toISOString();
  const metadataBytes = encoder.encode(JSON.stringify({
    app: "plantcare",
    version: BACKUP_VERSION,
    exportedAt: estimatedAt,
    settings: normalizeSettings(settings),
    plants,
    photos: [],
    photosIncluded: true,
    photosComplete: true,
    wateringSnapshots: createWateringSnapshots(plants, estimatedAt),
    globalNotes,
  }, null, 2)).byteLength;
  const estimatedPhotoBytes = photosToExport.reduce((total, photo) => {
    const base64Bytes = 4 * Math.ceil(photo.blob.size / 3);
    const chunkCount = Math.ceil(base64Bytes / PHOTO_BASE64_CHUNK_SIZE);
    // Each pretty-printed JSON chunk also costs quotes, comma/newline and
    // indentation; budget conservatively before allocating the Base64 strings.
    const chunkOverhead = 12 * chunkCount + 16;
    const photoMetadataBytes = encoder.encode(JSON.stringify({
      id: photo.id, plantId: photo.plantId, mimeType: photo.mimeType,
      width: photo.width, height: photo.height, createdAt: photo.createdAt,
      byteLength: photo.blob.size,
    }, null, 2)).byteLength;
    return total + base64Bytes + chunkOverhead + photoMetadataBytes + 32;
  }, 0);
  validateBackupFileSize(metadataBytes + estimatedPhotoBytes + 4096);

  // Read independent IndexedDB Blobs concurrently instead of serially.
  const exportedPhotos = await Promise.all(photosToExport.map(async photo => ({
    id: photo.id,
    plantId: photo.plantId,
    mimeType: photo.mimeType || photo.blob.type || "application/octet-stream",
    width: photo.width,
    height: photo.height,
    createdAt: photo.createdAt,
    byteLength: photo.blob.size,
    dataBase64: bytesToBase64(new Uint8Array(await photo.blob.arrayBuffer())),
  })));

  return createBackup(plants, settings, globalNotes, exportedPhotos);
}

export function createWateringSnapshots(
  plants: UserPlant[],
  exportedAt: string,
): WateringBackupSnapshot[] {
  const now = Date.parse(exportedAt);
  if (!Number.isFinite(now)) throw new Error("Некорректная дата создания резервной копии.");

  return plants
    .filter(plant => plant.deletedAt === null)
    .map(plant => {
      const status = getWateringStatus(plant, now);
      return {
        plantId: plant.id,
        lastWateredDate: getLastWateredDate(plant.wateringHistory),
        intervalDays: plant.wateringInterval,
        statusAtExport: status.label,
        statusColor: status.color,
        daysUntil: status.daysUntil,
        calculatedAt: exportedAt,
      };
    });
}

export function createBackup(
  plants: UserPlant[],
  settings: PlantCareSettings = DEFAULT_SETTINGS,
  globalNotes: BackupGlobalNote[] = [],
  photos: BackupPhoto[] = [],
): PlantCareBackup {
  const exportedAt = new Date().toISOString();
  return {
    app: "plantcare",
    version: BACKUP_VERSION,
    exportedAt,
    settings: normalizeSettings(settings),
    plants,
    photos,
    photosIncluded: true,
    photosComplete: true,
    wateringSnapshots: createWateringSnapshots(plants, exportedAt),
    globalNotes: globalNotes.filter(note =>
      typeof note.id === "string" &&
      typeof note.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(note.date) &&
      typeof note.content === "string" &&
      typeof note.createdAt === "string" &&
      typeof note.updatedAt === "string",
    ),
  };
}

export function restoreBackupPhotos(photos: BackupPhoto[]): PlantPhoto[] {
  return photos.map(photo => {
    const bytes = base64ToBytes(photo.dataBase64);
    if (bytes.byteLength !== photo.byteLength || bytes.byteLength <= 0) {
      throw new Error("Размер фотографии " + photo.id + " не совпадает с резервной копией.");
    }
    return {
      id: photo.id,
      plantId: photo.plantId,
      mimeType: photo.mimeType,
      width: photo.width,
      height: photo.height,
      createdAt: photo.createdAt,
      blob: new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: photo.mimeType }),
    };
  });
}

export function parseBackup(
  raw: unknown,
): BackupParseResult {
  if (
    !isRecord(raw) ||
    !Array.isArray(raw.plants)
  ) {
    return {
      backup: null,
      error:
        "Файл не является резервной копией PlantCare.",
    };
  }

  const version = raw.version;

  if (
    version !== 1 &&
    version !== 2 &&
    version !== 3 &&
    version !== 4 &&
    version !== BACKUP_VERSION
  ) {
    return {
      backup: null,
      error:
        "Эта версия резервной копии пока не поддерживается.",
    };
  }

  if (
    version >= 2 &&
    raw.app !== "plantcare"
  ) {
    return {
      backup: null,
      error:
        "Файл создан другим приложением.",
    };
  }

  const plants =
    raw.plants.map(migratePlant);

  if (
    plants.some(
      plant => plant === null,
    )
  ) {
    return {
      backup: null,
      error:
        "В файле есть повреждённые записи растений.",
    };
  }

  const photosIncluded = (version === 3 || version === 4 || version === BACKUP_VERSION) && Array.isArray(raw.photos);
  if ((version === 3 || version === 4 || version === BACKUP_VERSION) && !photosIncluded) {
    return { backup: null, error: "Полная резервная копия не содержит списка фотографий." };
  }
  const activePlants = (plants as UserPlant[]).filter(plant => plant.deletedAt === null);
  const plantIds = new Set((plants as UserPlant[]).map(plant => plant.id));
  const referencesByPlant = new Map(activePlants.map(plant => [plant.id, new Set(getPlantPhotoIds(plant))]));
  const photoReferenceOwners = new Map<string, Set<string>>();
  for (const plant of activePlants) {
    for (const photoId of getPlantPhotoIds(plant)) {
      const owners = photoReferenceOwners.get(photoId) ?? new Set<string>();
      owners.add(plant.id);
      photoReferenceOwners.set(photoId, owners);
    }
  }
  const seenPhotoIds = new Set<string>();
  const photos: BackupPhoto[] = [];
  if (photosIncluded) {
    for (const item of raw.photos as unknown[]) {
      if (!isRecord(item)) {
        return { backup: null, error: "В резервной копии обнаружена повреждённая фотография или неверная связь с растением." };
      }
      const photoBase64 = version >= 5 && Array.isArray(item.dataBase64Chunks)
        ? item.dataBase64Chunks.every((chunk): chunk is string => typeof chunk === "string")
          ? item.dataBase64Chunks.join("")
          : null
        : item.dataBase64;
      if (
        typeof photoBase64 !== "string" ||
        typeof item.id !== "string" || !item.id ||
        typeof item.plantId !== "string" || !item.plantId ||
        (version >= 3 && (
          !plantIds.has(item.plantId) ||
          (version === 3 && !referencesByPlant.get(item.plantId)?.has(item.id)) ||
          (photoReferenceOwners.has(item.id) && (
            photoReferenceOwners.get(item.id)?.size !== 1 ||
            !photoReferenceOwners.get(item.id)?.has(item.plantId)
          ))
        )) ||
        typeof item.mimeType !== "string" || !item.mimeType ||
        typeof item.width !== "number" || !Number.isFinite(item.width) || item.width < 0 ||
        typeof item.height !== "number" || !Number.isFinite(item.height) || item.height < 0 ||
        typeof item.createdAt !== "string" || !Number.isFinite(Date.parse(item.createdAt)) ||
        typeof item.byteLength !== "number" || !Number.isInteger(item.byteLength) || item.byteLength <= 0 ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(photoBase64) ||
        seenPhotoIds.has(item.id)
      ) {
        return { backup: null, error: "В резервной копии обнаружена повреждённая фотография или неверная связь с растением." };
      }
      const padding = photoBase64.endsWith("==") ? 2 : photoBase64.endsWith("=") ? 1 : 0;
      const decodedLength = (photoBase64.length / 4) * 3 - padding;
      if (decodedLength !== item.byteLength) {
        return { backup: null, error: "Размер фотографии " + item.id + " не соответствует её данным." };
      }
      seenPhotoIds.add(item.id);
      // Validate legacy archive entries, but retain only photos referenced by
      // an active plant. This removes deleted/orphaned photos on import.
      if (photoReferenceOwners.has(item.id)) {
        photos.push({ ...item, dataBase64: photoBase64 } as unknown as BackupPhoto);
      }
    }
  }

  if (photosIncluded) {
    for (const [plantId, photoIds] of referencesByPlant) {
      for (const photoId of photoIds) {
        if (!seenPhotoIds.has(photoId)) {
          return { backup: null, error: "В полной резервной копии отсутствует Blob фотографии " + photoId + " растения " + plantId + "." };
        }
      }
    }
  }

  const backup: PlantCareBackup = {
    app: "plantcare",
    version: BACKUP_VERSION,
    exportedAt: typeof raw.exportedAt === "string" ? raw.exportedAt : new Date().toISOString(),
    settings: version === 1 ? { ...DEFAULT_SETTINGS } : normalizeSettings(raw.settings),
    plants: plants as UserPlant[],
    photos,
    photosIncluded,
    photosComplete: (version === 4 || version === BACKUP_VERSION) && raw.photosComplete === true,
    wateringSnapshots: Array.isArray(raw.wateringSnapshots)
      ? raw.wateringSnapshots.filter((item): item is WateringBackupSnapshot =>
          isRecord(item) &&
          typeof item.plantId === "string" && plantIds.has(item.plantId) &&
          (item.lastWateredDate === null || (typeof item.lastWateredDate === "string" && Number.isFinite(Date.parse(item.lastWateredDate)))) &&
          typeof item.intervalDays === "number" && Number.isFinite(item.intervalDays) &&
          typeof item.statusAtExport === "string" &&
          (item.statusColor === "green" || item.statusColor === "yellow" || item.statusColor === "red" || item.statusColor === "gray") &&
          typeof item.daysUntil === "number" && Number.isFinite(item.daysUntil) &&
          typeof item.calculatedAt === "string" && Number.isFinite(Date.parse(item.calculatedAt)),
        )
      : [],
    ...(Array.isArray(raw.globalNotes)
      ? {
          globalNotes: raw.globalNotes.filter((item): item is BackupGlobalNote =>
            isRecord(item) &&
            typeof item.id === "string" &&
            typeof item.date === "string" &&
            /^\d{4}-\d{2}-\d{2}$/.test(item.date) &&
            typeof item.content === "string" &&
            typeof item.createdAt === "string" &&
            typeof item.updatedAt === "string" &&
            (item.deletedAt === undefined || item.deletedAt === null ||
              (typeof item.deletedAt === "string" && Number.isFinite(Date.parse(item.deletedAt)))),
          ),
        }
      : {}),
  };

  return {
    backup,
    ...(version === 1
      ? {
          migratedFrom: 1,
        }
      : {}),
  };
}

export function serializeBackup(
  backup: PlantCareBackup,
): string {
  const readableBackup = {
    ...backup,
    // Store photo payloads as short JSON string chunks so editors can navigate
    // the backup without a single multi-megabyte line per image.
    photos: backup.photos.map(({ dataBase64, ...photo }) => ({
      ...photo,
      dataBase64Chunks: dataBase64.match(new RegExp(`.{1,${PHOTO_BASE64_CHUNK_SIZE}}`, "g")) ?? [],
    })),
  };

  return JSON.stringify(
    readableBackup,
    null,
    2,
  );
}

export function downloadBackup(
  backup: PlantCareBackup,
): void {
  // Photo payloads are chunked into separate JSON array entries by serializeBackup.
  const blob = new Blob(
    [serializeBackup(backup)],
    {
      type:
        "application/json;charset=utf-8",
    },
  );
  validateBackupFileSize(blob.size);
  const url =
    URL.createObjectURL(blob);
  const link =
    document.createElement("a");

  link.href = url;
  link.download =
    `plantcare-${backup.exportedAt.slice(0, 10)}.json`;

  document.body.appendChild(link);
  link.click();
  link.remove();

  window.setTimeout(
    () =>
      URL.revokeObjectURL(url),
    0,
  );
}
