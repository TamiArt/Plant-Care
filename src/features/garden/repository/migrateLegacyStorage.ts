import type {
  PlantLocation,
  PlantPhoto,
  UserPlant,
} from "../types";

import {
  dataUrlToFile,
  preparePhoto,
} from "../services/preparePhoto";

import {
  getGardenDb,
} from "./gardenDb";

const LEGACY_STORAGE_KEY =
  "plantcare_v1";

const MIGRATION_META_KEY =
  "legacy-local-storage-migrated-v1";

const MIGRATION_REPORT_META_KEY =
  "legacy-local-storage-migration-report-v1";

export interface LegacyStorageMigrationReport {
  sourceRecordCount: number;
  migratedPlantCount: number;
  migratedPhotoCount: number;
  skippedRecordCount: number;
  legacySourcePreserved: boolean;
}

type UnknownRecord =
  Record<string, unknown>;

function isRecord(
  value: unknown,
): value is UnknownRecord {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function stringArray(
  value: unknown,
): string[] {
  return Array.isArray(value)
    ? value.filter(
        (
          item,
        ): item is string =>
          typeof item === "string",
      )
    : [];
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

function normalizeLocation(
  value: unknown,
): PlantLocation {
  return value === "outdoor"
    ? "outdoor"
    : "home";
}

function normalizePlant(
  value: UnknownRecord,
  photoId: string | null,
  migrationTime: string,
): UserPlant | null {
  if (
    typeof value.id !==
      "string" ||
    typeof value.nickname !==
      "string"
  ) {
    return null;
  }

  const addedAt =
    typeof value.addedAt ===
    "string"
      ? value.addedAt
      : migrationTime.slice(
          0,
          10,
        );

  const createdAt =
    /^\d{4}-\d{2}-\d{2}$/.test(
      addedAt,
    )
      ? `${addedAt}T00:00:00.000Z`
      : migrationTime;

  return {
    id: value.id,

    catalogId:
      typeof value.catalogId ===
      "string"
        ? value.catalogId
        : null,

    customName:
      typeof value.customName ===
      "string"
        ? value.customName
        : undefined,

    customLatinName:
      typeof value
        .customLatinName ===
      "string"
        ? value.customLatinName
        : undefined,

    customDescription:
      typeof value
        .customDescription ===
      "string"
        ? value.customDescription
        : undefined,

    customEmoji:
      typeof value.customEmoji ===
      "string"
        ? value.customEmoji
        : undefined,

    nickname: value.nickname,

    photoId,

    wateringInterval:
      typeof value
        .wateringInterval ===
      "number"
        ? value.wateringInterval
        : 7,

    wateringHistory:
      stringArray(
        value.wateringHistory,
      ),

    mistingHistory:
      stringArray(
        value.mistingHistory,
      ),

    fertilizingInterval:
      typeof value
        .fertilizingInterval ===
      "number"
        ? value.fertilizingInterval
        : 30,

    fertilizingHistory:
      stringArray(
        value.fertilizingHistory,
      ),

    addedAt,

    location:
      normalizeLocation(
        value.location,
      ),

    notes:
      Array.isArray(value.notes)
        ? (
            value.notes as
              UserPlant["notes"]
          )
        : [],

    reminders:
      Array.isArray(
        value.reminders,
      )
        ? (
            value.reminders as
              UserPlant["reminders"]
          )
        : [],

    externalTaxon:
      isRecord(
        value.externalTaxon,
      )
        ? (
            value.externalTaxon as
              unknown as
              UserPlant[
                "externalTaxon"
              ]
          )
        : undefined,

    createdAt,

    updatedAt:
      migrationTime,

    deletedAt: null,
  };
}

export async function migrateLegacyStorage(): Promise<LegacyStorageMigrationReport> {
  const database = await getGardenDb();
  const migrationState = await database.get("meta", MIGRATION_META_KEY);
  const storedReport = await database.get("meta", MIGRATION_REPORT_META_KEY);

  if (migrationState?.value === true) {
    const report = isRecord(storedReport?.value)
      ? storedReport.value as unknown as LegacyStorageMigrationReport
      : {
          sourceRecordCount: 0,
          migratedPlantCount: 0,
          migratedPhotoCount: 0,
          skippedRecordCount: 0,
          legacySourcePreserved: false,
        };
    return {
      ...report,
      legacySourcePreserved:
        localStorage.getItem(LEGACY_STORAGE_KEY) !== null ||
        report.legacySourcePreserved,
    };
  }

  const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
  if (!raw) {
    const report: LegacyStorageMigrationReport = {
      sourceRecordCount: 0,
      migratedPlantCount: 0,
      migratedPhotoCount: 0,
      skippedRecordCount: 0,
      legacySourcePreserved: false,
    };
    await database.put("meta", { key: MIGRATION_META_KEY, value: true });
    await database.put("meta", { key: MIGRATION_REPORT_META_KEY, value: report });
    return report;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      "Старые данные сада содержат некорректный JSON. Исходная запись localStorage сохранена; текущие данные IndexedDB не изменялись.",
    );
  }

  if (!Array.isArray(parsed)) {
    throw new Error(
      "Старые данные сада имеют неподдерживаемую структуру. Исходная запись localStorage сохранена; текущие данные IndexedDB не изменялись.",
    );
  }

  const migrationTime = new Date().toISOString();
  const plants: UserPlant[] = [];
  const photos: PlantPhoto[] = [];
  let skippedRecordCount = 0;

  for (const item of parsed) {
    if (
      !isRecord(item) ||
      typeof item.id !== "string" ||
      item.id.length === 0 ||
      typeof item.nickname !== "string" ||
      item.nickname.trim().length === 0
    ) {
      skippedRecordCount += 1;
      continue;
    }

    let photoId: string | null = null;
    if (
      typeof item.photo === "string" &&
      item.photo.startsWith("data:image/")
    ) {
      const file = await dataUrlToFile(item.photo, `legacy-${item.id}`);
      const prepared = await preparePhoto(file);
      photoId = createId();
      photos.push({
        id: photoId,
        plantId: item.id,
        blob: prepared.blob,
        mimeType: prepared.mimeType,
        width: prepared.width,
        height: prepared.height,
        createdAt: migrationTime,
      });
    }

    const plant = normalizePlant(item, photoId, migrationTime);
    if (plant) plants.push(plant);
    else skippedRecordCount += 1;
  }

  const report: LegacyStorageMigrationReport = {
    sourceRecordCount: parsed.length,
    migratedPlantCount: plants.length,
    migratedPhotoCount: photos.length,
    skippedRecordCount,
    legacySourcePreserved: skippedRecordCount > 0,
  };

  const transaction = database.transaction(
    ["plants", "photos", "meta"],
    "readwrite",
  );
  const plantStore = transaction.objectStore("plants");
  const photoStore = transaction.objectStore("photos");
  const metaStore = transaction.objectStore("meta");

  for (const plant of plants) {
    await plantStore.put(plant);
  }
  for (const photo of photos) {
    await photoStore.put(photo);
  }
  await metaStore.put({ key: MIGRATION_META_KEY, value: true });
  await metaStore.put({ key: MIGRATION_REPORT_META_KEY, value: report });
  await transaction.done;

  // Keep the complete legacy source whenever any entry was skipped.
  // It is deliberately not deleted just because some valid entries migrated.
  if (!report.legacySourcePreserved) {
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  }

  return {
    ...report,
    legacySourcePreserved:
      localStorage.getItem(LEGACY_STORAGE_KEY) !== null ||
      report.legacySourcePreserved,
  };
}
