import { useState } from "react";
import { Activity, Copy, RefreshCw } from "lucide-react";
import { getGardenDb } from "../../garden/repository/gardenDb";
import { getPlantPhotoIds } from "../../garden/model/photos";

interface DiagnosticReport {
  generatedAt: string;
  origin: string;
  browserOnline: boolean;
  cookiesEnabled: boolean;
  auth?: Record<string, unknown>;
  worker?: Record<string, unknown>;
  localIndexedDb?: Record<string, unknown>;
  errors: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text.trim()) return { __diagnosticBodyKind: "empty" };
  try { return JSON.parse(text) as unknown; } catch { return { invalidJson: true }; }
}

async function collectDiagnostics(): Promise<DiagnosticReport> {
  const report: DiagnosticReport = {
    generatedAt: new Date().toISOString(),
    origin: window.location.origin,
    browserOnline: navigator.onLine,
    cookiesEnabled: navigator.cookieEnabled,
    errors: [],
  };

  const tasks = await Promise.allSettled([
    (async () => {
      const startedAt = Date.now();
      let response: Response;
      try {
        response = await fetch("/api/health", {
          method: "GET",
          credentials: "include",
          cache: "no-store",
          headers: { Accept: "application/json" },
        });
      } catch (reason) {
        const error = reason instanceof Error ? reason : new Error("Network error");
        report.worker = {
          httpResponseReceived: false,
          requestPath: "/api/health",
          durationMs: Date.now() - startedAt,
          networkErrorName: error.name,
          networkErrorMessage: error.message.slice(0, 240),
        };
        throw error;
      }
      const body = await readJson(response);
      const data = isRecord(body) ? body : {};
      report.worker = {
        httpResponseReceived: true,
        httpStatus: response.status,
        responseOk: response.ok,
        workerBuild: data.workerBuild ?? response.headers.get("x-plantcare-worker-build"),
        bodyKind: data.__diagnosticBodyKind === "empty" ? "empty" : data.invalidJson === true ? "invalid-json" : isRecord(body) ? "object" : body === null ? "null" : typeof body,
        database: data.database ?? null,
        schemaReady: data.schemaReady ?? null,
        missingTables: data.missingTables ?? [],
        missingColumns: data.missingColumns ?? [],
        missingTriggers: data.missingTriggers ?? [],
        unsafeTriggers: data.unsafeTriggers ?? [],
        appliedMigrations: data.appliedMigrations ?? [],
        pendingMigrations: data.pendingMigrations ?? [],
        migrationLedgerAvailable: data.migrationLedgerAvailable ?? null,
        migrationLedgerConflicts: data.migrationLedgerConflicts ?? [],
        migrationExecutionBlocked: data.migrationExecutionBlocked ?? null,
        durationMs: Date.now() - startedAt,
        contentType: response.headers.get("content-type"),
        cacheControl: response.headers.get("cache-control"),
        vercelRequestIdPresent: Boolean(response.headers.get("x-vercel-id")),
        cloudflareRayPresent: Boolean(response.headers.get("cf-ray")),
      };
      if (!response.ok) report.errors.push(`Worker health вернул HTTP ${response.status}`);
    })(),
    (async () => {
      const startedAt = Date.now();
      const url = new URL("/api/auth/get-session", window.location.origin);
      url.searchParams.set("plantcareDiagnostic", String(startedAt));
      let response: Response;
      try {
        response = await fetch(url, {
          method: "GET",
          credentials: "include",
          cache: "no-store",
          headers: { Accept: "application/json" },
        });
      } catch (reason) {
        const error = reason instanceof Error ? reason : new Error("Network error");
        report.auth = {
          httpResponseReceived: false,
          requestPath: "/api/auth/get-session",
          durationMs: Date.now() - startedAt,
          networkErrorName: error.name,
          networkErrorMessage: error.message.slice(0, 240),
          browserOnline: navigator.onLine,
          cookiesEnabled: navigator.cookieEnabled,
        };
        throw error;
      }
      const body = await readJson(response);
      const data = isRecord(body) ? body : null;
      report.auth = {
        httpResponseReceived: true,
        httpStatus: response.status,
        responseOk: response.ok,
        redirected: response.redirected,
        responseType: response.type,
        contentType: response.headers.get("content-type"),
        cacheControl: response.headers.get("cache-control"),
        workerBuild: response.headers.get("x-plantcare-worker-build"),
        userPresent: Boolean(data?.user),
        sessionPresent: Boolean(data?.session),
        sessionState: data?.user && data?.session ? "authenticated" : body === null ? "no-active-session" : "incomplete-session-response",
        errorCode: typeof data?.code === "string" ? data.code : null,
        diagnosticStage: typeof data?.diagnosticStage === "string" ? data.diagnosticStage : null,
        bodyKind: data?.__diagnosticBodyKind === "empty" ? "empty" : data?.invalidJson === true ? "invalid-json" : body === null ? "null" : data ? "object" : Array.isArray(body) ? "array" : typeof body,
        durationMs: Date.now() - startedAt,
        vercelRequestIdPresent: Boolean(response.headers.get("x-vercel-id")),
        cloudflareRayPresent: Boolean(response.headers.get("cf-ray")),
      };
      if (!response.ok) report.errors.push(`Auth endpoint вернул HTTP ${response.status}`);
    })(),
    (async () => {
      const db = await getGardenDb();
      const stores = Array.from(db.objectStoreNames);
      const requiredStores: Array<"plants" | "photos" | "meta"> = ["plants", "photos", "meta"];
      const missingStores = requiredStores.filter(name => !stores.includes(name));
      if (missingStores.length > 0) {
        throw new Error(`В IndexedDB отсутствуют хранилища: ${missingStores.join(", ")}. Диагностика остановлена без изменений.`);
      }
      const transaction = db.transaction(requiredStores, "readonly");
      const [plants, photos] = await Promise.all([
        transaction.objectStore("plants").getAll(),
        transaction.objectStore("photos").getAll(),
      ]);
      await transaction.done;
      const activePlants = plants.filter(plant => plant.deletedAt == null);
      const photoById = new Map(photos.map(photo => [photo.id, photo]));
      let missingReferences = 0;
      let wrongOwners = 0;
      const referencedIds = new Set<string>();
      for (const plant of activePlants) {
        for (const photoId of getPlantPhotoIds(plant)) {
          referencedIds.add(photoId);
          const photo = photoById.get(photoId);
          if (!photo) missingReferences++;
          else if (photo.plantId !== plant.id) wrongOwners++;
        }
      }
      const validBlobs = photos.filter(photo => photo.blob instanceof Blob && photo.blob.size > 0);
      report.localIndexedDb = {
        databaseName: db.name,
        databaseVersion: db.version,
        objectStores: Array.from(db.objectStoreNames),
        plantRecords: plants.length,
        activePlantRecords: activePlants.length,
        deletedPlantRecords: plants.length - activePlants.length,
        photoRecords: photos.length,
        photoRecordsWithNonEmptyBlob: validBlobs.length,
        missingOrEmptyBlobRecords: photos.length - validBlobs.length,
        totalBlobBytes: validBlobs.reduce((sum, photo) => sum + photo.blob.size, 0),
        missingActivePhotoReferences: missingReferences,
        wrongPlantPhotoReferences: wrongOwners,
        unreferencedPhotoRecords: photos.filter(photo => !referencedIds.has(photo.id)).length,
        legacyLocalStoragePresent: localStorage.getItem("plantcare_v1") !== null,
      };
    })(),
  ]);

  for (const task of tasks) {
    if (task.status === "rejected") {
      report.errors.push(task.reason instanceof Error ? task.reason.message : "Диагностическая проверка завершилась ошибкой");
    }
  }
  return report;
}

export function SystemDiagnosticsCard() {
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<DiagnosticReport | null>(null);
  const [error, setError] = useState("");
  const [copyStatus, setCopyStatus] = useState("");

  const run = async () => {
    if (loading) return;
    setLoading(true);
    setError("");
    setCopyStatus("");
    try {
      setReport(await collectDiagnostics());
    } catch (reason) {
      setReport(null);
      setError(reason instanceof Error ? reason.message : "Не удалось собрать диагностику");
    } finally {
      setLoading(false);
    }
  };

  const copy = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
      setCopyStatus("Технический отчёт скопирован.");
    } catch {
      setCopyStatus("Не удалось скопировать отчёт. Откройте консоль и сохраните объект PlantCare diagnostics.");
      console.error("[PlantCare Sync] PlantCare diagnostics", report);
    }
  };

  return (
    <section className="mb-4 rounded-2xl border border-border bg-card p-4">
      <div className="mb-2 flex items-center gap-2">
        <Activity size={16} className="text-primary" />
        <h3 className="text-sm font-semibold text-foreground">Техническая диагностика</h3>
      </div>
      <p className="mb-3 text-xs leading-relaxed text-muted-foreground">
        Проверяет авторизацию, Worker/D1 и локальные записи IndexedDB раздельно. Только чтение: ничего не синхронизирует, не изменяет и не удаляет.
      </p>
      <button
        type="button"
        disabled={loading}
        onClick={() => void run()}
        className="flex w-full items-center justify-center gap-2 rounded-xl border border-border py-2.5 text-xs font-medium text-foreground disabled:opacity-50"
      >
        <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
        {loading ? "Проверяем три подсистемы…" : "Запустить диагностику"}
      </button>
      {error && <p role="alert" className="mt-2 text-xs text-red-700">{error}</p>}
      {report && (
        <div className="mt-3 space-y-2">
          <div className="rounded-xl bg-secondary p-3 text-xs">
            <p className="font-semibold text-foreground">Локальное хранилище</p>
            <p className="mt-1 text-muted-foreground">
              {String(report.localIndexedDb?.activePlantRecords ?? "—")} активных растений · {String(report.localIndexedDb?.photoRecordsWithNonEmptyBlob ?? "—")} фото с Blob · {String(report.localIndexedDb?.missingActivePhotoReferences ?? "—")} отсутствующих связей
            </p>
          </div>
          <div className="rounded-xl bg-secondary p-3 text-xs">
            <p className="font-semibold text-foreground">Авторизация</p>
            <p className="mt-1 text-muted-foreground">
              HTTP {String(report.auth?.httpStatus ?? "нет ответа")} · сессия: {report.auth?.sessionPresent ? "есть" : "не подтверждена"} · Worker: {String(report.auth?.workerBuild ?? "не определён")}
            </p>
          </div>
          <div className="rounded-xl bg-secondary p-3 text-xs">
            <p className="font-semibold text-foreground">Worker / D1</p>
            <p className="mt-1 text-muted-foreground">
              HTTP {String(report.worker?.httpStatus ?? "нет ответа")} · схема: {report.worker?.schemaReady === true ? "готова" : report.worker?.schemaReady === false ? "не готова" : "неизвестно"}
            </p>
            <p className="mt-1 break-words text-muted-foreground">
              {Array.isArray(report.worker?.missingColumns) ? report.worker.missingColumns.join(", ") : ""}
              {Array.isArray(report.worker?.missingTriggers) && report.worker.missingTriggers.length ? `; ${report.worker.missingTriggers.join(", ")}` : ""}
              {Array.isArray(report.worker?.unsafeTriggers) && report.worker.unsafeTriggers.length ? `; unsafe: ${report.worker.unsafeTriggers.join(", ")}` : ""}
            </p>
          </div>
          {report.errors.length > 0 && (
            <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
              {report.errors.join("; ")}
            </div>
          )}
          <button type="button" onClick={() => void copy()} className="flex w-full items-center justify-center gap-2 rounded-xl border border-border py-2 text-xs font-medium text-foreground">
            <Copy size={14} /> Скопировать полный отчёт
          </button>
          {copyStatus && <p role="status" className="text-xs text-muted-foreground">{copyStatus}</p>}
        </div>
      )}
    </section>
  );
}
