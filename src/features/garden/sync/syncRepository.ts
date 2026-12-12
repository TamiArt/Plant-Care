import { logGardenSync } from "./syncLogger";
import {
  normalizeSupplementalLight,
} from "../model/carePreferences";
import { mergeSyncedPlant } from "../model/careSyncMerge";
import type {
  UserPlant,
} from "../types";

/**
 * В браузере API всегда same-origin.
 *
 * Development:
 * /api -> Vite -> localhost:8787
 *
 * Production:
 * /api -> Vercel -> Cloudflare Worker
 */
const API_BASE_URL =
  "/api";

let previousCloudSnapshotSignature: string | null = null;

let workerProbeAt = 0;
let workerProbePromise: Promise<void> | null = null;

async function probeWorkerRuntime(force = false): Promise<void> {
  const now = Date.now();
  if (!force && now - workerProbeAt < 60_000) return;
  if (workerProbePromise) return workerProbePromise;

  workerProbePromise = (async () => {
    const startedAt = Date.now();
    try {
      const response = await fetch(`${API_BASE_URL}/health`, {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const data: unknown = await response.json().catch(() => null);
      const record = isRecord(data) ? data : {};
      const workerBuild = typeof record.workerBuild === "string" ? record.workerBuild : null;
      // Sync is allowed only against the exact Worker build that includes
      // partial-schema photo diagnostics, sync policy and API rate limiter.
      const expectedBuild = "manual-sync-rate-limit-primary-photo-v1";
      const supportedBuilds = [expectedBuild];
      const buildMatches = typeof workerBuild === "string" && supportedBuilds.includes(workerBuild);
      const schemaReady = record.schemaReady === true;
      const authSchemaReady = record.authSchemaReady === true;
      const apiRateLimitConfigured = record.apiRateLimitConfigured === true;
      const authMissingTables = Array.isArray(record.authMissingTables)
        ? record.authMissingTables.filter((item): item is string => typeof item === "string")
        : [];
      const missingTables = Array.isArray(record.missingTables)
        ? record.missingTables.filter((item): item is string => typeof item === "string")
        : [];
      const missingColumns = Array.isArray(record.missingColumns)
        ? record.missingColumns.filter((item): item is string => typeof item === "string")
        : [];
      const missingTriggers = Array.isArray(record.missingTriggers)
        ? record.missingTriggers.filter((item): item is string => typeof item === "string")
        : [];
      const unsafeTriggers = Array.isArray(record.unsafeTriggers)
        ? record.unsafeTriggers.filter((item): item is string => typeof item === "string")
        : [];
      const appliedMigrations = Array.isArray(record.appliedMigrations)
        ? record.appliedMigrations.filter((item): item is string => typeof item === "string")
        : [];
      const pendingMigrations = Array.isArray(record.pendingMigrations)
        ? record.pendingMigrations.filter((item): item is string => typeof item === "string")
        : [];
      const likelyMigrations = Array.isArray(record.likelyMigrations)
        ? record.likelyMigrations.filter((item): item is string => typeof item === "string")
        : [];
      const migrationLedgerAvailable = record.migrationLedgerAvailable === true;
      const migrationLedgerWarning = typeof record.migrationLedgerWarning === "string"
        ? record.migrationLedgerWarning
        : null;
      const migrationSafetyWarnings = Array.isArray(record.migrationSafetyWarnings)
        ? record.migrationSafetyWarnings.filter((item): item is string => typeof item === "string")
        : [];
      const diagnosticStage = typeof record.diagnosticStage === "string" ? record.diagnosticStage : null;
      const diagnosticErrorCode = typeof record.errorCode === "string" ? record.errorCode : null;
      const diagnosticErrorName = typeof record.errorName === "string" ? record.errorName : null;
      const duplicateMigrationVersions = Array.isArray(record.duplicateMigrationVersions)
        ? record.duplicateMigrationVersions.filter((item): item is string => typeof item === "string")
        : [];
      const migrationLedgerConflicts = Array.isArray(record.migrationLedgerConflicts)
        ? record.migrationLedgerConflicts.filter((item): item is string => typeof item === "string")
        : [];
      const migrationExecutionBlocked = record.migrationExecutionBlocked === true;
      const healthy = response.ok &&
        record.ok === true &&
        record.database === true &&
        buildMatches &&
        schemaReady &&
        apiRateLimitConfigured;

      logGardenSync("worker.runtime-probe", {
        httpStatus: response.status,
        ok: response.ok && record.ok === true,
        databaseAvailable: record.database === true,
        schemaReady,
        authSchemaReady,
        apiRateLimitConfigured,
        authMissingTables: authMissingTables.join(",") || null,
        missingTableCount: missingTables.length,
        missingTables: missingTables.join(",") || null,
        missingColumnCount: missingColumns.length,
        missingColumns: missingColumns.join(",") || null,
        missingTriggerCount: missingTriggers.length,
        missingTriggers: missingTriggers.join(",") || null,
        unsafeTriggerCount: unsafeTriggers.length,
        unsafeTriggers: unsafeTriggers.join(",") || null,
        migrationLedgerAvailable,
        appliedMigrations: appliedMigrations.join(",") || null,
        pendingMigrations: pendingMigrations.join(",") || null,
        likelyMigrations: likelyMigrations.join(",") || null,
        migrationLedgerWarning,
        migrationSafetyWarnings: migrationSafetyWarnings.join(" | ") || null,
        duplicateMigrationVersions: duplicateMigrationVersions.join(" | ") || null,
        migrationLedgerConflicts: migrationLedgerConflicts.join(" | ") || null,
        migrationExecutionBlocked,
        diagnosticStage,
        diagnosticErrorCode,
        diagnosticErrorName,
        workerBuild,
        expectedBuild,
        buildMatches,
        supportedBuilds: supportedBuilds.join(","),
        durationMs: Date.now() - startedAt,
      }, healthy ? "info" : "error");

      if (!healthy) {
        const reason = diagnosticErrorCode === "worker_health_check_failed"
          ? "worker-health-check-failed"
          : !response.ok
            ? "health-endpoint-http-error"
          : record.database !== true
            ? "database-unavailable"
            : !buildMatches
              ? "worker-build-mismatch"
              : !schemaReady
                ? "database-schema-incomplete"
                : !apiRateLimitConfigured
                  ? "api-rate-limit-unavailable"
                  : "health-check-failed";
        logGardenSync("worker.runtime-version-mismatch", {
          reason,
          httpStatus: response.status,
          workerBuild,
          expectedBuild,
          schemaReady,
          authSchemaReady,
          authMissingTables: authMissingTables.join(",") || null,
          missingTableCount: missingTables.length,
          missingTables: missingTables.join(",") || null,
          missingColumnCount: missingColumns.length,
          missingColumns: missingColumns.join(",") || null,
          missingTriggerCount: missingTriggers.length,
          missingTriggers: missingTriggers.join(",") || null,
          unsafeTriggerCount: unsafeTriggers.length,
          unsafeTriggers: unsafeTriggers.join(",") || null,
          migrationLedgerAvailable,
          appliedMigrations: appliedMigrations.join(",") || null,
          pendingMigrations: pendingMigrations.join(",") || null,
          likelyMigrations: likelyMigrations.join(",") || null,
          migrationLedgerWarning,
          migrationSafetyWarnings: migrationSafetyWarnings.join(" | ") || null,
          duplicateMigrationVersions: duplicateMigrationVersions.join(" | ") || null,
          migrationLedgerConflicts: migrationLedgerConflicts.join(" | ") || null,
          migrationExecutionBlocked,
          diagnosticStage,
          diagnosticErrorCode,
          diagnosticErrorName,
        }, "error");

        if (reason === "database-schema-incomplete") {
          const schemaProblems = [
            ...missingTables.map(table => `таблица ${table}`),
            ...authMissingTables.map(table => `таблица авторизации ${table} в AUTH_DB`),
            ...missingColumns.map(column => `поле ${column}`),
            ...missingTriggers.map(trigger => `отсутствует trigger ${trigger}`),
            ...unsafeTriggers.map(trigger => `небезопасный старый trigger ${trigger}`),
          ];
          const diagnosticSections = [
            schemaProblems.length ? `Обнаружены проблемы: ${schemaProblems.join("; ")}.` : "",
            likelyMigrations.length ? `По структуре предположительно нужны миграции: ${likelyMigrations.join(", ")}.` : "",
            migrationLedgerAvailable
              ? `В истории D1 отмечены применёнными: ${appliedMigrations.join(", ") || "нет записей"}. Ожидают применения по журналу: ${pendingMigrations.join(", ") || "нет"}.`
              : migrationLedgerWarning ?? "История миграций D1 недоступна.",
            ...duplicateMigrationVersions.map(item => `Информационное предупреждение о повторяющемся префиксе миграций D1: ${item}. В закреплённом Wrangler 4.120.0 порядок определяется числовым префиксом, затем лексикографически по имени файла; для 0004 сначала выполняется 0004_care_preferences.sql, затем 0004_photo_deletion_tombstones.sql. Сам по себе повтор префикса не блокирует миграции. Не переименовывайте файлы, уже записанные в d1_migrations.`),
            ...migrationLedgerConflicts,
            ...migrationSafetyWarnings,
            migrationExecutionBlocked
              ? "Автоматическое применение миграций заблокировано диагностикой безопасности. Не запускайте wrangler d1 migrations apply: сначала требуется сверить фактическую схему, журнал D1 и содержимое облачной галереи."
              : "",
            "Фотографии в IndexedDB этого устройства не изменялись. Проверка облачной схемы не читает и не удаляет локальные Blob.",
            "Синхронизация растений и передача фотографий остановлены до безопасного согласования D1.",
          ].filter(Boolean);
          throw new Error(
            `Облачная база PlantCare не соответствует версии приложения. ${diagnosticSections.join("\n\n")}`,
          );
        }
        if (reason === "worker-health-check-failed") {
          throw new Error(
            `Worker подключился к D1, но не смог завершить проверку структуры базы. Этап: ${diagnosticStage ?? "не определён"}; код: ${diagnosticErrorCode ?? "не определён"}; тип ошибки: ${diagnosticErrorName ?? "не определён"}. Локальные данные и фотографии не отправлялись.`,
          );
        }
        if (reason === "worker-build-mismatch") {
          throw new Error(
            "Сервер PlantCare ещё не обновлён до совместимой версии. Синхронизация приостановлена; локальные данные не отправлялись.",
          );
        }
        throw new Error(
          "Не удалось подтвердить готовность облачного сервера PlantCare. Синхронизация приостановлена; локальные данные не отправлялись.",
        );
      }

      workerProbeAt = now;
    } catch (error) {
      logGardenSync("worker.runtime-probe-failed", {
        durationMs: Date.now() - startedAt,
        error: error instanceof Error ? error.message : "network error",
      }, "error");
      throw error;
    }
  })().finally(() => {
    workerProbePromise = null;
  });
  return workerProbePromise;
}

export interface CloudSyncResult {
  plants: UserPlant[];
  syncedAt: string;
}

interface UnknownRecord {
  [key: string]: unknown;
}

function isRecord(
  value: unknown,
): value is UnknownRecord {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function isIsoDate(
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

function normalizePhotoGallery(
  photoId: string | null,
  value: unknown,
  deletedValue: unknown = [],
): { photoId: string | null; photoIds: string[]; deletedPhotoIds: string[] } {
  const deletedPhotoIds = Array.isArray(deletedValue) ? [...new Set(deletedValue.filter((item): item is string => typeof item === "string" && item.length > 0))] : [];
  const ids = Array.isArray(value)
    ? value.filter(
        (item): item is string =>
          typeof item === "string" &&
          item.length > 0 && !deletedPhotoIds.includes(item),
      )
    : [];

  const uniqueIds = [...new Set(ids)];

  // A stale primary photo must not override a deletion tombstone.
  if (
    photoId &&
    !deletedPhotoIds.includes(photoId) &&
    !uniqueIds.includes(photoId)
  ) {
    uniqueIds.unshift(photoId);
  }

  const boundedIds = uniqueIds.slice(0, 3);

  return {
    photoIds: boundedIds,
    deletedPhotoIds,
    photoId:
      photoId && boundedIds.includes(photoId)
        ? photoId
        : boundedIds[0] ?? null,
  };
}

function normalizeRemotePlant(
  value: unknown,
): UserPlant {
  if (!isRecord(value)) {
    throw new Error(
      "Сервер вернул некорректное растение.",
    );
  }

  if (
    typeof value.id !==
      "string" ||
    typeof value.nickname !==
      "string" ||
    !isIsoDate(
      value.createdAt,
    ) ||
    !isIsoDate(
      value.updatedAt,
    )
  ) {
    throw new Error(
      "Сервер вернул растение с некорректными обязательными полями.",
    );
  }

  return {
    id:
      value.id,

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

    nickname:
      value.nickname,

    ...normalizePhotoGallery(
      typeof value.photoId === "string"
        ? value.photoId
        : null,
      value.photoIds,
      value.deletedPhotoIds,
    ),

    wateringInterval:
      typeof value
        .wateringInterval ===
      "number"
        ? value.wateringInterval
        : 7,

    wateringHistory:
      Array.isArray(
        value.wateringHistory,
      )
        ? value.wateringHistory.filter(
            (
              item,
            ): item is string =>
              typeof item ===
              "string",
          )
        : [],

    mistingEnabled:
      value.mistingEnabled !== false,

    mistingHistory:
      Array.isArray(
        value.mistingHistory,
      )
        ? value.mistingHistory.filter(
            (
              item,
            ): item is string =>
              typeof item ===
              "string",
          )
        : [],

    fertilizingInterval:
      typeof value
        .fertilizingInterval ===
      "number"
        ? value.fertilizingInterval
        : 30,

    fertilizingHistory:
      Array.isArray(
        value.fertilizingHistory,
      )
        ? value.fertilizingHistory.filter(
            (
              item,
            ): item is string =>
              typeof item ===
              "string",
          )
        : [],

    supplementalLight:
      normalizeSupplementalLight(
        value.supplementalLight,
      ),

    addedAt:
      typeof value.addedAt ===
      "string"
        ? value.addedAt
        : value.createdAt.slice(
            0,
            10,
          ),

    location:
      value.location ===
      "outdoor"
        ? "outdoor"
        : "home",

    notes:
      Array.isArray(
        value.notes,
      )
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
              UserPlant[
                "reminders"
              ]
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

    createdAt:
      value.createdAt,

    updatedAt:
      value.updatedAt,

    deletedAt:
      isIsoDate(
        value.deletedAt,
      )
        ? value.deletedAt
        : null,
  };
}

async function readError(
  response: Response,
): Promise<string> {
  try {
    const data: unknown =
      await response.json();

    if (
      isRecord(data) &&
      typeof data.error ===
        "string"
    ) {
      return data.error;
    }
  } catch {
    // Ignore JSON parse failure.
  }

  return `HTTP ${response.status}`;
}

export async function syncPlantsWithCloud(
  localPlants: UserPlant[],
): Promise<CloudSyncResult> {
  const startedAt = Date.now();
  const requestId = crypto.randomUUID?.() ?? `sync-${startedAt}`;
  await probeWorkerRuntime();
  logGardenSync("push.started", {
    requestId,
    endpoint: `${API_BASE_URL}/sync/plants`,
    localPlantCount: localPlants.length,
    localDeletedPlantCount: localPlants.filter(plant => plant.deletedAt !== null).length,
  });
  let response: Response | undefined;
  const maxAttempts = 3;
  const retryDelaysMs = [250, 750] as const;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      response = await fetch(
        `${API_BASE_URL}/sync/plants`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ plants: localPlants }),
        },
      );
    } catch (error) {
      logGardenSync("push.network-error", {
        requestId,
        attempt: attempt + 1,
        durationMs: Date.now() - startedAt,
        error: error instanceof Error ? error.message : "network error",
      }, "warn");
      if (attempt === maxAttempts - 1) throw error;
      const delayMs = retryDelaysMs[attempt];
      logGardenSync("push.retry-scheduled", {
        requestId,
        attempt: attempt + 1,
        nextAttempt: attempt + 2,
        maxAttempts,
        delayMs,
        reason: "network-error",
      }, "warn");
      await new Promise(resolve => setTimeout(resolve, delayMs));
      continue;
    }

    logGardenSync("push.response", {
      requestId,
      attempt: attempt + 1,
      httpStatus: response.status,
      ok: response.ok,
    }, response.ok ? "info" : "warn");

    if (response.ok) break;

    if (response.status === 409) {
      let retryableConflict = false;
      try {
        const conflictBody: unknown = await response.clone().json();
        retryableConflict =
          isRecord(conflictBody) &&
          conflictBody.retryable === true;
      } catch {
        // Non-JSON or non-retryable conflicts are handled below.
      }

      if (!retryableConflict || attempt === maxAttempts - 1) break;
      const delayMs = 150 * (attempt + 1);
      logGardenSync("push.retry-scheduled", {
        requestId,
        attempt: attempt + 1,
        nextAttempt: attempt + 2,
        maxAttempts,
        delayMs,
        reason: "retryable-concurrent-conflict",
      }, "warn");
      await new Promise(resolve => setTimeout(resolve, delayMs));
      continue;
    }

    const retryableServerFailure = [408, 425, 429, 500, 502, 503, 504].includes(response.status);
    if (!retryableServerFailure || attempt === maxAttempts - 1) break;

    const delayMs = retryDelaysMs[attempt];
    logGardenSync("push.retry-scheduled", {
      requestId,
      httpStatus: response.status,
      attempt: attempt + 1,
      nextAttempt: attempt + 2,
      maxAttempts,
      delayMs,
      reason: "transient-server-response",
    }, "warn");
    await new Promise(resolve => setTimeout(resolve, delayMs));
  }

  if (!response || !response.ok) {
    const message = response
      ? await readError(response)
      : "Синхронизация не была выполнена.";
    logGardenSync("push.failed", {
      requestId,
      httpStatus: response?.status ?? null,
      durationMs: Date.now() - startedAt,
      error: message,
    }, "error");
    throw new Error(message);
  }

  const data: unknown =
    await response.json();

  if (
    !isRecord(data) ||
    !Array.isArray(
      data.plants,
    ) ||
    !isIsoDate(
      data.syncedAt,
    )
  ) {
    throw new Error(
      "Сервер вернул некорректный результат синхронизации.",
    );
  }

  const plants = data.plants.map(normalizeRemotePlant);
  logGardenSync("push.completed", {
    requestId,
    httpStatus: response.status,
    durationMs: Date.now() - startedAt,
    submittedPlantCount: localPlants.length,
    confirmedPlantCount: plants.length,
    confirmedLatestPlantUpdatedAt: plants.reduce<string | null>(
      (latest, plant) => !latest || plant.updatedAt > latest ? plant.updatedAt : latest,
      null,
    ),
    syncedAt: data.syncedAt,
  });
  return { plants, syncedAt: data.syncedAt };
}

/**
 * Read-only cloud snapshot used when another device may have changed the
 * garden. Unlike a full sync this request never uploads stale local records
 * or photo binaries; local edits are merged by the repository afterwards.
 */
export async function getPlantsFromCloud(): Promise<CloudSyncResult> {
  const startedAt = Date.now();
  const requestId = crypto.randomUUID?.() ?? `pull-${startedAt}`;
  await probeWorkerRuntime();
  logGardenSync("pull.started", { requestId, endpoint: `${API_BASE_URL}/sync/plants` });
  let response: Response;
  try {
    response = await fetch(
      `${API_BASE_URL}/sync/plants`,
      {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      },
    );
  } catch (error) {
    logGardenSync("pull.network-error", {
      requestId,
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : "network error",
    }, "error");
    throw error;
  }

  if (!response.ok) {
    const message = await readError(response);
    logGardenSync("pull.failed", {
      requestId,
      httpStatus: response.status,
      durationMs: Date.now() - startedAt,
      error: message,
    }, "error");
    throw new Error(message);
  }

  const data: unknown = await response.json();
  if (
    !isRecord(data) ||
    !Array.isArray(data.plants) ||
    !isIsoDate(data.syncedAt)
  ) {
    throw new Error("Сервер вернул некорректный снимок сада.");
  }

  const plants = data.plants.map(normalizeRemotePlant);
  const signature = plants
    .map(plant => `${plant.id}:${plant.updatedAt}:${plant.deletedAt ?? ""}`)
    .sort()
    .join("|");
  const snapshotChanged = previousCloudSnapshotSignature !== null &&
    previousCloudSnapshotSignature !== signature;
  previousCloudSnapshotSignature = signature;
  logGardenSync("pull.completed", {
    requestId,
    httpStatus: response.status,
    durationMs: Date.now() - startedAt,
    remotePlantCount: plants.length,
    remoteDeletedPlantCount: plants.filter(plant => plant.deletedAt !== null).length,
    remoteLatestPlantUpdatedAt: plants.reduce<string | null>(
      (latest, plant) => !latest || plant.updatedAt > latest ? plant.updatedAt : latest,
      null,
    ),
    remoteSnapshotChangedSincePreviousPull: snapshotChanged,
    syncedAt: data.syncedAt,
  });
  return { plants, syncedAt: data.syncedAt };
}


/**
 * Reconcile a read-only cloud snapshot with the latest IndexedDB state.
 * Cloud data wins by updatedAt, but edits made while the GET was in flight
 * and local-only records are retained instead of being erased by a snapshot
 * replacement.
 */
export function mergeCloudSnapshotWithLocalRecords(
  remotePlants: UserPlant[],
  latestLocalPlants: UserPlant[],
): UserPlant[] {
  const localById = new Map(latestLocalPlants.map(plant => [plant.id, plant]));
  const mergedById = new Map<string, UserPlant>();

  for (const remotePlant of remotePlants) {
    const localPlant = localById.get(remotePlant.id);
    mergedById.set(
      remotePlant.id,
      localPlant ? mergeSyncedPlant(localPlant, remotePlant) : remotePlant,
    );
  }

  for (const localPlant of latestLocalPlants) {
    if (!mergedById.has(localPlant.id)) {
      mergedById.set(localPlant.id, localPlant);
    }
  }

  return [...mergedById.values()];
}
