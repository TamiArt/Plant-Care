import { logGardenSync } from "../syncLogger";

export type PhotoSyncIssueStatus =
  | "missing_photo_row"
  | "deleted_photo_row"
  | "missing_photo_blob"
  | "wrong_plant"
  | "duplicate_reference"
  | "missing_plant"
  | "deleted_plant"
  | "deleted_photo_reference"
  | "missing_plant_reference"
  | "reference_check_limited"
  | "deletion_state_unavailable";

export interface PhotoSyncIssue {
  plantId: string;
  photoId: string;
  status: PhotoSyncIssueStatus;
}

export interface PhotoMembershipIssue extends PhotoSyncIssue {}

export interface PhotoSyncDiagnostics {
  ok: true;
  checkedAt: string;
  checkedReferences: number;
  confirmedReferences: number;
  issues: PhotoSyncIssue[];
  requestedCheckedReferences?: number;
  requestedReferencesTruncated?: boolean;
  requestedConfirmedReferences?: number;
  requestedIssues?: PhotoMembershipIssue[];
  cloudDiagnosticsAvailable?: boolean;
  schemaReady?: boolean;
  missingTables?: string[];
  missingColumns?: string[];
  missingTriggers?: string[];
  unsafeTriggers?: string[];
  migrationLedgerAvailable?: boolean;
  appliedMigrations?: string[];
  pendingMigrations?: string[];
  likelyMigrations?: string[];
  migrationLedgerConflicts?: string[];
  migrationExecutionBlocked?: boolean;
  cloudPhotoRows?: {
    totalRecords: number;
    activeRecords: number;
    tombstonedRecords: number;
    referencedByAvailablePlantFields: number;
    notReferencedByAvailablePlantFields: number;
    referenceCoverageLimited: boolean;
    deletionStateLimited: boolean;
  };
}

export async function getPhotoSyncDiagnostics(
  localReferences: Array<{ plantId: string; photoId: string }> = [],
): Promise<PhotoSyncDiagnostics> {
  const startedAt = Date.now();
  const params = new URLSearchParams();
  const references = localReferences.slice(0, 50);
  for (const reference of references) {
    params.append("ref", `${reference.plantId}:${reference.photoId}`);
  }
  logGardenSync("photo.full-diagnostics.request-started", {
    localReferenceCount: localReferences.length,
    requestedReferenceCount: references.length,
    truncatedReferenceCount: Math.max(0, localReferences.length - references.length),
  });
  let response: Response;
  try {
    const query = params.toString();
    response = await fetch(`/api/sync/photo-diagnostics${query ? `?${query}` : ""}`, {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
  } catch (error) {
    logGardenSync("photo.full-diagnostics.network-failed", {
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : "network error",
    }, "error");
    throw new Error("Не удалось связаться с сервером проверки фотографий. Проверьте интернет и повторите попытку.");
  }

  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    let code: string | null = null;
    let missingTables: string[] = [];
    let missingColumns: string[] = [];
    let missingTriggers: string[] = [];
    let unsafeTriggers: string[] = [];
    let appliedMigrations: string[] = [];
    let pendingMigrations: string[] = [];
    let likelyMigrations: string[] = [];
    let migrationLedgerAvailable = false;
    let migrationLedgerWarning: string | null = null;
    let migrationSafetyWarnings: string[] = [];
    let duplicateMigrationVersions: string[] = [];
    let diagnosticStage: string | null = null;
    let diagnosticErrorName: string | null = null;
    try {
      const body: unknown = await response.json();
      if (typeof body === "object" && body !== null) {
        if ("error" in body && typeof body.error === "string") message = body.error;
        if ("code" in body && typeof body.code === "string") code = body.code;
        if ("missingTables" in body && Array.isArray(body.missingTables)) {
          missingTables = body.missingTables.filter((item): item is string => typeof item === "string");
        }
        if ("missingColumns" in body && Array.isArray(body.missingColumns)) {
          missingColumns = body.missingColumns.filter((item): item is string => typeof item === "string");
        }
        if ("missingTriggers" in body && Array.isArray(body.missingTriggers)) {
          missingTriggers = body.missingTriggers.filter((item): item is string => typeof item === "string");
        }
        if ("unsafeTriggers" in body && Array.isArray(body.unsafeTriggers)) {
          unsafeTriggers = body.unsafeTriggers.filter((item): item is string => typeof item === "string");
        }
        if ("appliedMigrations" in body && Array.isArray(body.appliedMigrations)) {
          appliedMigrations = body.appliedMigrations.filter((item): item is string => typeof item === "string");
        }
        if ("pendingMigrations" in body && Array.isArray(body.pendingMigrations)) {
          pendingMigrations = body.pendingMigrations.filter((item): item is string => typeof item === "string");
        }
        if ("likelyMigrations" in body && Array.isArray(body.likelyMigrations)) {
          likelyMigrations = body.likelyMigrations.filter((item): item is string => typeof item === "string");
        }
        migrationLedgerAvailable = "migrationLedgerAvailable" in body && body.migrationLedgerAvailable === true;
        if ("migrationLedgerWarning" in body && typeof body.migrationLedgerWarning === "string") {
          migrationLedgerWarning = body.migrationLedgerWarning;
        }
        if ("migrationSafetyWarnings" in body && Array.isArray(body.migrationSafetyWarnings)) {
          migrationSafetyWarnings = body.migrationSafetyWarnings.filter((item): item is string => typeof item === "string");
        }
        if ("duplicateMigrationVersions" in body && Array.isArray(body.duplicateMigrationVersions)) {
          duplicateMigrationVersions = body.duplicateMigrationVersions.filter((item): item is string => typeof item === "string");
        }
        if ("diagnosticStage" in body && typeof body.diagnosticStage === "string") diagnosticStage = body.diagnosticStage;
        if ("errorName" in body && typeof body.errorName === "string") diagnosticErrorName = body.errorName;
      }
    } catch {
      // Keep the HTTP status as the fallback message.
    }
    logGardenSync("photo.full-diagnostics.request-failed", {
      httpStatus: response.status,
      code,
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
      durationMs: Date.now() - startedAt,
      error: message,
    }, "error");
    if (code === "schema_migration_required") {
      const schemaProblems = [
        ...missingTables.map(table => `таблица ${table}`),
        ...missingColumns.map(column => `поле ${column}`),
        ...missingTriggers.map(trigger => `отсутствует trigger ${trigger}`),
        ...unsafeTriggers.map(trigger => `устаревший trigger ${trigger}`),
      ];
      const diagnosticSections = [
        schemaProblems.length ? `Обнаружены проблемы: ${schemaProblems.join("; ")}.` : "",
        likelyMigrations.length ? `Предположительно нужны миграции: ${likelyMigrations.join(", ")}.` : "",
        migrationLedgerAvailable
          ? `Применены по журналу: ${appliedMigrations.join(", ") || "нет записей"}. Ожидают применения: ${pendingMigrations.join(", ") || "нет"}.`
          : migrationLedgerWarning ?? "Журнал миграций D1 недоступен.",
        ...duplicateMigrationVersions.map(item => `Повторяется номер миграции D1: ${item}. Требуется проверить порядок применения.`),
        ...migrationSafetyWarnings,
        "Локальные фотографии IndexedDB этим запросом не читаются и не изменяются.",
      ].filter(Boolean);
      throw new Error(`${message} ${diagnosticSections.join("\n\n")} Синхронизация остановлена до проверки миграций.`);
    }
    if (code) {
      const stageDetails = diagnosticStage
        ? ` Этап: ${diagnosticStage}; тип ошибки: ${diagnosticErrorName ?? "не определён"}.`
        : "";
      throw new Error(`${message} Код диагностики: ${code}.${stageDetails}`);
    }
    throw new Error(message);
  }

  const result: unknown = await response.json();
  if (typeof result !== "object" || result === null ||
      !("ok" in result) || result.ok !== true ||
      !("checkedAt" in result) || typeof result.checkedAt !== "string" ||
      !("checkedReferences" in result) || typeof result.checkedReferences !== "number" ||
      !("confirmedReferences" in result) || typeof result.confirmedReferences !== "number" ||
      !("issues" in result) || !Array.isArray(result.issues)) {
    logGardenSync("photo.full-diagnostics.invalid-response", {
      httpStatus: response.status,
      durationMs: Date.now() - startedAt,
    }, "error");
    throw new Error("Сервер вернул некорректный отчёт диагностики.");
  }

  const diagnostics = result as PhotoSyncDiagnostics;
  diagnostics.requestedReferencesTruncated = localReferences.length > references.length;
  logGardenSync("photo.full-diagnostics.request-completed", {
    httpStatus: response.status,
    checkedReferences: diagnostics.checkedReferences,
    confirmedReferences: diagnostics.confirmedReferences,
    issueCount: diagnostics.issues.length,
    requestedCheckedReferences: diagnostics.requestedCheckedReferences ?? 0,
    requestedReferencesTruncated: diagnostics.requestedReferencesTruncated,
    requestedConfirmedReferences: diagnostics.requestedConfirmedReferences ?? 0,
    requestedIssueCount: diagnostics.requestedIssues?.length ?? 0,
    durationMs: Date.now() - startedAt,
  }, diagnostics.issues.length ? "warn" : "info");
  return diagnostics;
}
