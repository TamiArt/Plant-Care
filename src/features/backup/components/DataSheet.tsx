import {
  useRef,
  useState,
  type ChangeEvent,
} from "react";

import {
  AnimatePresence,
  motion,
} from "motion/react";

import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  LogIn,
  LogOut,
  Search,
  Upload,
  UserRound,
  X,
} from "lucide-react";

import type {
  PlantPhoto,
  UserPlant,
} from "../../garden/types";

import type {
  GardenSyncStatus,
} from "../../garden/hooks/useGarden";

import {
  SyncStatusCard,
} from "./SyncStatusCard";

import type {
  AuthResult,
  AuthUser,
} from "../../auth";

import {
  getPhotoSyncDiagnostics,
  type PhotoSyncDiagnostics,
} from "../../garden/sync/photos/photoSyncDiagnostics";
import {
  getAllPlantPhotos,
  getAllPlantRecords,
} from "../../garden/repository/gardenRepository";
import {
  getPlantPhotoIds,
} from "../../garden/model/photos";
import {
  logGardenSync,
} from "../../garden/sync/syncLogger";
import { SystemDiagnosticsCard } from "./SystemDiagnosticsCard";

import {
  createFullBackup,
  MAX_BACKUP_FILE_BYTES,
  downloadBackup,
  mergeBackupPlants,
  parseBackup,
  restoreBackupPhotos,
  type PlantCareSettings,
  type BackupGlobalNote,
} from "../backup";

interface LocalPhotoStorageDiagnostics {
  storedPhotoCount: number;
  referencedPhotoCount: number;
  missingLocalPhotoCount: number;
  invalidBlobCount: number;
  totalBlobBytes: number;
}

export interface DataSheetProps {
  plants: UserPlant[];
  globalNotes: BackupGlobalNote[];
  globalNotesReady: boolean;
  settings: PlantCareSettings;
  authUser: AuthUser | null;
  authLoading: boolean;
  authError?: string | null;
  accountMismatch: boolean;
  accountOwnershipNeedsConfirmation: boolean;
  onConfirmAccountOwnership: () => Promise<boolean>;
  syncStatus:
    GardenSyncStatus;
  syncError:
    string | null;
  lastSyncedAt:
    string | null;

  onSync: () => void;  

  onOpenAuth: () => void;

  onLogout: () => Promise<AuthResult>;

  onImport: (
    plants: UserPlant[],
    settings: PlantCareSettings | null,
    mode: "replace" | "merge",
    globalNotes: BackupGlobalNote[] | undefined,
    photos: PlantPhoto[],
    photosComplete: boolean,
  ) => Promise<void>;

  onClose: () => void;
}

export function DataSheet({
  plants,
  globalNotes,
  globalNotesReady,
  settings,
  authUser,
  authLoading,
  authError,
  accountMismatch,
  accountOwnershipNeedsConfirmation,
  onConfirmAccountOwnership,

  syncStatus,
  syncError,
  lastSyncedAt,
  onSync,

  onOpenAuth,
  onLogout,
  onImport,
  onClose,
}: DataSheetProps) {
  const fileRef =
    useRef<HTMLInputElement>(null);

  const [status, setStatus] =
    useState<
      "idle" | "success" | "error"
    >("idle");

  const [errorMsg, setErrorMsg] =
    useState("");
  const [ownershipConfirmationLoading, setOwnershipConfirmationLoading] = useState(false);
  const [ownershipConfirmationError, setOwnershipConfirmationError] = useState("");
  const [exportLoading, setExportLoading] = useState(false);
  const [importedPhotoCount, setImportedPhotoCount] = useState(0);
  const [photosIncluded, setPhotosIncluded] = useState(true);

  const [
    importedCount,
    setImportedCount,
  ] = useState(0);

  const [mergeMode, setMergeMode] =
    useState<"replace" | "merge">(
      "merge",
    );

  const [photoDiagnostics, setPhotoDiagnostics] =
    useState<PhotoSyncDiagnostics | null>(null);
  const [photoDiagnosticsLoading, setPhotoDiagnosticsLoading] =
    useState(false);
  const [photoDiagnosticsError, setPhotoDiagnosticsError] =
    useState("");
  const [localPhotoDiagnostics, setLocalPhotoDiagnostics] =
    useState<LocalPhotoStorageDiagnostics | null>(null);
  const [diagnosticCopyStatus, setDiagnosticCopyStatus] =
    useState("");

  const handleConfirmAccountOwnership = async () => {
    if (ownershipConfirmationLoading) return;
    setOwnershipConfirmationLoading(true);
    setOwnershipConfirmationError("");
    try {
      const confirmed = await onConfirmAccountOwnership();
      if (!confirmed) {
        setOwnershipConfirmationError("Не удалось подтвердить привязку. Данные не отправлялись; проверьте состояние хранилища и повторите попытку.");
      }
    } catch (error) {
      setOwnershipConfirmationError(error instanceof Error ? error.message : "Не удалось подтвердить владельца локального сада.");
    } finally {
      setOwnershipConfirmationLoading(false);
    }
  };

  const handlePhotoDiagnostics = async () => {
    if (photoDiagnosticsLoading || !authUser) return;
    setPhotoDiagnosticsLoading(true);
    setPhotoDiagnosticsError("");
    setDiagnosticCopyStatus("");
    setPhotoDiagnostics(null);
    setLocalPhotoDiagnostics(null);
    let localChecked = false;
    let localError: string | null = null;

    try {
      const localPhotos = await getAllPlantPhotos();
      const localReferences = plants
        .filter(plant => plant.deletedAt === null)
        .flatMap(plant => getPlantPhotoIds(plant).map(photoId => ({
          plantId: plant.id,
          photoId,
        })));
      const referencedPhotoIds = new Set(localReferences.map(reference => reference.photoId));
      const localPhotoIds = new Set(localPhotos.map(photo => photo.id));
      const localSummary: LocalPhotoStorageDiagnostics = {
        storedPhotoCount: localPhotos.length,
        referencedPhotoCount: referencedPhotoIds.size,
        missingLocalPhotoCount: [...referencedPhotoIds].filter(id => !localPhotoIds.has(id)).length,
        invalidBlobCount: localPhotos.filter(photo => !(photo.blob instanceof Blob) || photo.blob.size <= 0).length,
        totalBlobBytes: localPhotos.reduce((total, photo) => total + (photo.blob instanceof Blob ? photo.blob.size : 0), 0),
      };
      localChecked = true;
      setLocalPhotoDiagnostics(localSummary);
      logGardenSync("photo.local-indexeddb-diagnostics.completed", {
        storedPhotoCount: localSummary.storedPhotoCount,
        referencedPhotoCount: localSummary.referencedPhotoCount,
        missingLocalPhotoCount: localSummary.missingLocalPhotoCount,
        invalidBlobCount: localSummary.invalidBlobCount,
        totalBlobBytes: localSummary.totalBlobBytes,
      }, localSummary.missingLocalPhotoCount || localSummary.invalidBlobCount ? "warn" : "info");
    } catch (error) {
      localError = error instanceof Error ? error.message : "IndexedDB read failed";
      setLocalPhotoDiagnostics(null);
      logGardenSync("photo.local-indexeddb-diagnostics.failed", { error: localError }, "error");
    }

    try {
      const localReferences = plants
        .filter(plant => plant.deletedAt === null)
        .flatMap(plant => getPlantPhotoIds(plant).map(photoId => ({
          plantId: plant.id,
          photoId,
        })));
      setPhotoDiagnostics(await getPhotoSyncDiagnostics(localReferences));
      if (localError) setPhotoDiagnosticsError(`Локальная проверка IndexedDB не выполнена: ${localError}`);
    } catch (error) {
      setPhotoDiagnostics(null);
      const cloudError = error instanceof Error ? error.message : "Не удалось проверить фотографии.";
      const message = localError
        ? `Локальная проверка IndexedDB: ${localError}. Облачная проверка: ${cloudError}`
        : cloudError;
      setPhotoDiagnosticsError(message);
      logGardenSync("photo.mobile-diagnostics.failed", {
        localIndexedDbChecked: localChecked,
        localIndexedDbError: localError,
        error: cloudError,
      }, "error");
    } finally {
      setPhotoDiagnosticsLoading(false);
    }
  };

  const [
    logoutLoading,
    setLogoutLoading,
  ] = useState(false);

  const [
    logoutError,
    setLogoutError,
  ] = useState("");

  const handleCopyPhotoReport = async () => {
    const report = {
      generatedAt: new Date().toISOString(),
      app: "PlantCare",
      syncErrorPresent: Boolean(syncError),
      photoDiagnosticsError: photoDiagnosticsError || null,
      localIndexedDb: localPhotoDiagnostics,
      cloudPhotoDiagnostics: photoDiagnostics ? {
        checkedAt: photoDiagnostics.checkedAt,
        checkedReferences: photoDiagnostics.checkedReferences,
        confirmedReferences: photoDiagnostics.confirmedReferences,
        issueCount: photoDiagnostics.issues.length,
        requestedCheckedReferences: photoDiagnostics.requestedCheckedReferences ?? 0,
        requestedConfirmedReferences: photoDiagnostics.requestedConfirmedReferences ?? 0,
        requestedIssues: photoDiagnostics.requestedIssues ?? [],
        issueCountsByStatus: photoDiagnostics.issues.reduce<Record<string, number>>((counts, issue) => {
          counts[issue.status] = (counts[issue.status] ?? 0) + 1;
          return counts;
        }, {}),
        schemaReady: photoDiagnostics.schemaReady ?? null,
        cloudDiagnosticsAvailable: photoDiagnostics.cloudDiagnosticsAvailable ?? null,
        missingTables: photoDiagnostics.missingTables ?? [],
        missingColumns: photoDiagnostics.missingColumns ?? [],
        missingTriggers: photoDiagnostics.missingTriggers ?? [],
        unsafeTriggers: photoDiagnostics.unsafeTriggers ?? [],
        migrationLedgerAvailable: photoDiagnostics.migrationLedgerAvailable ?? null,
        appliedMigrations: photoDiagnostics.appliedMigrations ?? [],
        pendingMigrations: photoDiagnostics.pendingMigrations ?? [],
        migrationLedgerConflicts: photoDiagnostics.migrationLedgerConflicts ?? [],
        migrationExecutionBlocked: photoDiagnostics.migrationExecutionBlocked ?? null,
        cloudPhotoRows: photoDiagnostics.cloudPhotoRows ?? null,
      } : null,
      note: "Diagnostic report contains counts and schema metadata only; no plant names, email, credentials or photo Blob data.",
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
      setDiagnosticCopyStatus("Отчёт скопирован. Его можно отправить для анализа.");
    } catch {
      setDiagnosticCopyStatus("Не удалось скопировать автоматически. Откройте консоль браузера и сохраните сообщения [PlantCare Sync].");
      console.error("[PlantCare Sync] mobile-diagnostic-report", report);
    }
  };

  const handleLogout = async () => {
    if (logoutLoading) {
      return;
    }

    setLogoutLoading(true);
    setLogoutError("");

    const result =
      await onLogout();

    setLogoutLoading(false);

    if (!result.ok) {
      setLogoutError(
        result.error ??
          "Не удалось выйти из аккаунта.",
      );
    }
  };

  const handleExportBackup = async () => {
    if (exportLoading) return;
    if (!globalNotesReady) {
      setStatus("error");
      setErrorMsg("Общие заметки ещё загружаются. Дождитесь завершения загрузки и повторите экспорт, чтобы архив содержал все заметки.");
      return;
    }
    const startedAt = performance.now();
    setExportLoading(true);
    setStatus("idle");
    setErrorMsg("");
    try {
      const [localPhotos, allPlantRecords] = await Promise.all([
        getAllPlantPhotos(),
        getAllPlantRecords(),
      ]);
      const storageReadMs = Math.round(performance.now() - startedAt);
      const backup = await createFullBackup(allPlantRecords, settings, globalNotes, localPhotos);
      const encodingMs = Math.round(performance.now() - startedAt) - storageReadMs;
      downloadBackup(backup);
      logGardenSync("backup.full-export.completed", {
        plantCount: backup.plants.length,
        photoCount: backup.photos.length,
        photoBytes: backup.photos.reduce((total, photo) => total + photo.byteLength, 0),
        storageReadMs,
        encodingMs,
        totalDurationMs: Math.round(performance.now() - startedAt),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Не удалось создать полную резервную копию.";
      setStatus("error");
      setErrorMsg(message);
      logGardenSync("backup.full-export.failed", { error: message }, "error");
    } finally {
      setExportLoading(false);
    }
  };

  const handleFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_BACKUP_FILE_BYTES) {
      setStatus("error");
      setErrorMsg("Файл резервной копии превышает безопасный лимит 100 МБ.");
      e.target.value = "";
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      void (async () => {
        try {
          const parsed = JSON.parse(reader.result as string);
          const result = parseBackup(parsed);
          if (!result.backup) {
            setStatus("error");
            setErrorMsg(result.error ?? "Файл повреждён или имеет неверный формат.");
            return;
          }

          const backup = result.backup;
          if (!globalNotesReady) {
            throw new Error("Импорт временно заблокирован: сначала дождитесь загрузки локальных общих заметок. Это предотвращает перезапись заметок, которые ещё не прочитаны из IndexedDB.");
          }
          const restoredPhotos = restoreBackupPhotos(backup.photos);
          const importedPlants = mergeMode === "merge"
            ? mergeBackupPlants(plants, backup.plants)
            : { plants: backup.plants, addedCount: backup.plants.length };

          await onImport(
            importedPlants.plants,
            mergeMode === "replace" ? backup.settings : null,
            mergeMode,
            backup.globalNotes,
            restoredPhotos,
            backup.photosComplete,
          );

          setImportedCount(importedPlants.addedCount);
          setImportedPhotoCount(restoredPhotos.length);
          setPhotosIncluded(backup.photosIncluded);
          setStatus("success");
          setErrorMsg(!backup.photosIncluded
            ? "Это резервная копия старого формата: фотографии в ней не сохранены. Растения восстановлены без Blob-файлов."
            : !backup.photosComplete
              ? "В файле есть фотографии, но это не полный архив всех локальных Blob. При импорте существующие локальные фото сохранены; отсутствующие в файле восстановить из него нельзя."
              : "");
          logGardenSync("backup.import.completed", {
            plantCount: importedPlants.addedCount,
            photoCount: restoredPhotos.length,
            photosIncluded: backup.photosIncluded,
            photosComplete: backup.photosComplete,
            mode: mergeMode,
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : "Не удалось восстановить резервную копию.";
          setStatus("error");
          setErrorMsg(message);
          logGardenSync("backup.import.failed", { error: message }, "error");
        } finally {
          e.target.value = "";
        }
      })();
    };
    reader.onerror = () => {
      setStatus("error");
      setErrorMsg("Не удалось прочитать файл резервной копии.");
      e.target.value = "";
    };
    reader.readAsText(file);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <div
        className="absolute inset-0 bg-foreground/40 backdrop-blur-sm"
        onClick={onClose}
      />

      <motion.div
        initial={{
          y: "100%",
        }}
        animate={{
          y: 0,
        }}
        exit={{
          y: "100%",
        }}
        transition={{
          type: "spring",
          damping: 28,
          stiffness: 280,
        }}
        className="
          relative
          max-h-[90dvh]
          w-full
          max-w-md
          overflow-y-auto
          rounded-t-3xl
          bg-background
        "
      >
        <div className="flex justify-center pb-1 pt-3">
          <div className="h-1 w-10 rounded-full bg-border" />
        </div>

        <div className="px-5 pb-8 pt-2">
          <div className="mb-5 flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-foreground">
                Мои данные
              </h2>

              <p className="text-xs text-muted-foreground">
                {plants.length} растений в саду
              </p>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="
                flex
                h-8
                w-8
                items-center
                justify-center
                rounded-full
                bg-muted
              "
              aria-label="Закрыть"
            >
              <X size={16} />
            </button>
          </div>

          {accountOwnershipNeedsConfirmation && (
            <div role="alert" className="mb-3 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
              <p className="font-semibold">Нужно подтвердить владельца локального сада</p>
              <p className="mt-1">
                На этом устройстве уже есть растения или фотографии, но приложение ещё не знает, к какой учётной записи они относятся.
                До подтверждения синхронизация заблокирована: данные не будут отправлены в облако и не будут удалены.
              </p>
              <p className="mt-1">
                Если это ваш актуальный сад и вы хотите связать его с открытым сейчас аккаунтом, подтвердите действие.
              </p>
              <button
                type="button"
                onClick={() => { void handleConfirmAccountOwnership(); }}
                disabled={ownershipConfirmationLoading}
                className="mt-3 rounded-xl bg-amber-900 px-3 py-2 font-semibold text-white disabled:opacity-60"
              >
                {ownershipConfirmationLoading ? "Подтверждаем…" : "Это мой сад — привязать к аккаунту"}
              </button>
              {ownershipConfirmationError && (
                <p className="mt-2 text-red-700">{ownershipConfirmationError}</p>
              )}
            </div>
          )}

          {accountMismatch && (
            <div role="alert" className="mb-3 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
              Не удалось подтвердить, что локальный сад принадлежит открытому аккаунту, либо он привязан к другой учётной записи. Синхронизация остановлена, чтобы не отправить данные не тому пользователю. Выйдите из текущего аккаунта и войдите в аккаунт-владелец. При таком выходе растения и фотографии останутся на устройстве; не очищайте данные сайта или IndexedDB.
            </div>
          )}

          {/* ACCOUNT */}

          <div className="mb-3 rounded-2xl border border-border bg-card p-4">
            <div className="mb-3 flex items-start gap-3">
              <div
                className="
                  flex
                  h-9
                  w-9
                  shrink-0
                  items-center
                  justify-center
                  rounded-full
                  bg-secondary
                  text-primary
                "
              >
                <UserRound size={18} />
              </div>

              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-foreground">
                  Аккаунт
                </p>

                {authLoading ? (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Проверяем вход…
                  </p>
                ) : authUser ? (
                  <>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {authUser.email}
                    </p>

                    <p className="mt-1 text-[11px] text-emerald-700">
                      Вы вошли в PlantCare
                    </p>
                  </>
                ) : (
                  <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                    Войдите, чтобы использовать
                    один аккаунт на телефоне
                    и компьютере.
                  </p>
                )}
              </div>
            </div>

            {!authLoading && !authUser && (
              <button
                type="button"
                onClick={onOpenAuth}
                className="
                  flex
                  w-full
                  items-center
                  justify-center
                  gap-2
                  rounded-xl
                  bg-primary
                  py-3
                  text-sm
                  font-medium
                  text-primary-foreground
                "
              >
                <LogIn size={16} />

                Войти или создать аккаунт
              </button>
            )}

            {!authLoading && authUser && (
              <button
                type="button"
                disabled={logoutLoading}
                onClick={() =>
                  void handleLogout()
                }
                className="
                  flex
                  w-full
                  items-center
                  justify-center
                  gap-2
                  rounded-xl
                  border
                  border-border
                  py-3
                  text-sm
                  font-medium
                  text-foreground
                  disabled:opacity-40
                "
              >
                <LogOut size={16} />

                {logoutLoading
                  ? "Выходим…"
                  : "Выйти"}
              </button>
            )}

            {logoutError && (
              <div className="mt-3 rounded-xl bg-red-50 p-3 text-xs text-red-700">
                {logoutError}
              </div>
            )}
          </div>

          {/* SYNC */}

          <SyncStatusCard
            authenticated={
              Boolean(authUser)
            }
            authError={authError ?? null}
            status={syncStatus}
            error={syncError}
            lastSyncedAt={
              lastSyncedAt
            }
            onSync={onSync}
          />

          <SystemDiagnosticsCard />

          {authUser && (
            <div className="mb-4 rounded-2xl border border-border bg-card p-4">
              <p className="mb-1 text-sm font-semibold text-foreground">
                Проверка фотографий
              </p>
              <p className="mb-3 text-xs leading-relaxed text-muted-foreground">
                Проверка выполняется отдельно для двух хранилищ: сначала читает количество Blob в IndexedDB телефона, затем проверяет облачные записи и структуру D1. Фотографии не загружаются, не удаляются и не перепривязываются.
              </p>
              <button
                type="button"
                disabled={photoDiagnosticsLoading}
                onClick={() => void handlePhotoDiagnostics()}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-border py-2.5 text-xs font-medium text-foreground disabled:opacity-50"
              >
                <Search size={14} />
                {photoDiagnosticsLoading ? "Проверяем…" : "Проверить связи фотографий"}
              </button>

              {localPhotoDiagnostics && (
                <div className="mt-3 rounded-xl border border-border bg-secondary p-3">
                  <p className="text-xs font-semibold text-foreground">1. Локальные фотографии — IndexedDB этого телефона</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    Blob-файлов: {localPhotoDiagnostics.storedPhotoCount}. Ссылок из активных растений: {localPhotoDiagnostics.referencedPhotoCount}. Общий объём: {(localPhotoDiagnostics.totalBlobBytes / (1024 * 1024)).toFixed(2)} МБ.
                  </p>
                  <p className={`mt-1 text-xs font-medium ${localPhotoDiagnostics.missingLocalPhotoCount || localPhotoDiagnostics.invalidBlobCount ? "text-red-700" : "text-emerald-700"}`}>
                    Не найдено локальных Blob: {localPhotoDiagnostics.missingLocalPhotoCount}. Пустых или некорректных Blob: {localPhotoDiagnostics.invalidBlobCount}.
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">Эта проверка только читает IndexedDB. Локальные фотографии остаются на телефоне.</p>
                </div>
              )}

              {photoDiagnosticsError && (
                <div role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs leading-relaxed text-red-800">
                  {photoDiagnostics ? (
                    <>
                      <p className="font-semibold">Локальная проверка IndexedDB не завершена</p>
                      <p className="mt-1 whitespace-pre-wrap break-words">{photoDiagnosticsError}</p>
                      <p className="mt-2">Облачная галерея проверена успешно; требуется отдельно разобраться с чтением локального хранилища телефона.</p>
                    </>
                  ) : (
                    <>
                      <p className="font-semibold">2. Облачная проверка не завершена</p>
                      <p className="mt-1 whitespace-pre-wrap break-words">{photoDiagnosticsError}</p>
                      <p className="mt-2 font-medium">Что это означает</p>
                      <p className="mt-1">Ошибка относится к серверной базе D1 и её миграциям. Она не означает, что Blob-фотографии удалены из IndexedDB. Синхронизация остаётся заблокированной, пока структура базы не будет безопасно согласована.</p>
                    </>
                  )}
                </div>
              )}

              {(photoDiagnosticsError || localPhotoDiagnostics) && (
                <button type="button" onClick={() => void handleCopyPhotoReport()} className="mt-2 w-full rounded-xl border border-border py-2 text-xs font-medium text-foreground">
                  Скопировать технический отчёт
                </button>
              )}
              {diagnosticCopyStatus && <p role="status" className="mt-2 text-xs text-muted-foreground">{diagnosticCopyStatus}</p>}

              {photoDiagnostics && (
                <div className="mt-3 rounded-xl bg-secondary p-3">
                  <p className="text-xs font-semibold text-foreground">2. Облачная галерея — D1</p>
                  <p className="mt-1 text-xs font-medium text-foreground">
                    В D1 найдено ссылок: {photoDiagnostics.checkedReferences}. Подтверждено: {photoDiagnostics.confirmedReferences}.
                  </p>
                  {typeof photoDiagnostics.requestedCheckedReferences === "number" && (
                    <p className="mt-1 text-xs font-medium text-foreground">
                      Сверено с телефоном: {photoDiagnostics.requestedCheckedReferences}. Подтверждено: {photoDiagnostics.requestedConfirmedReferences ?? 0}.
                    </p>
                  )}
                  {photoDiagnostics.cloudPhotoRows?.referenceCoverageLimited && (
                    <p role="alert" className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] leading-relaxed text-amber-900">
                      Проверка облачных связей неполная: в D1 отсутствует поле plants.photo_ids. Сейчас сервер видит только старое поле photo_id, поэтому проверены не все фотографии галереи. Дополнительные фото нельзя считать ни подтверждёнными, ни потерянными. Повторите проверку после безопасного применения миграции 0003_photo_gallery.sql.
                    </p>
                  )}
                  {photoDiagnostics.cloudPhotoRows?.deletionStateLimited && (
                    <p role="alert" className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] leading-relaxed text-amber-900">
                      Статус удаления фото нельзя проверить полностью: в D1 отсутствует plants.deleted_photo_ids. Такие ссылки не отмечаются как подтверждённые.
                    </p>
                  )}
                  {photoDiagnostics.requestedReferencesTruncated && (
                    <p role="alert" className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] leading-relaxed text-amber-900">
                      Проверены только первые 50 локальных ссылок. Остальные ссылки не проверялись; повторите проверку после сокращения списка или используйте полный диагностический отчёт.
                    </p>
                  )}
                  {(photoDiagnostics.requestedIssues?.length ?? 0) > 0 && (
                    <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2">
                      <p className="text-xs font-semibold text-amber-900">
                        Проблемы среди локальных ссылок: {photoDiagnostics.requestedIssues?.length}
                      </p>
                      <ul className="mt-2 space-y-1">
                        {photoDiagnostics.requestedIssues?.map(issue => (
                          <li key={issue.plantId + ":" + issue.photoId} className="break-all text-[11px] leading-relaxed text-amber-900">
                            <span className="font-medium">{issue.photoId}</span>
                            {" · "}
                            {issue.status === "reference_check_limited"
                              ? "нельзя проверить: в D1 отсутствует поле photo_ids"
                              : issue.status === "deletion_state_unavailable"
                                ? "нельзя подтвердить статус удаления: отсутствует deleted_photo_ids"
                                : issue.status === "missing_plant"
                              ? "растение отсутствует в D1"
                              : issue.status === "deleted_plant"
                                ? "растение помечено удалённым в D1"
                                : issue.status === "deleted_photo_reference"
                                  ? "ID находится в списке удалённых фото"
                                  : issue.status === "missing_plant_reference"
                                    ? "в записи D1 нет такой ссылки на фото"
                                    : issue.status === "missing_photo_row"
                                      ? "нет записи фотографии в D1"
                                      : issue.status === "deleted_photo_row"
                                        ? "запись фото помечена удалённой"
                                        : issue.status === "missing_photo_blob"
                                          ? "Blob отсутствует или размер не совпадает"
                                          : issue.status === "wrong_plant"
                                            ? "запись принадлежит другому растению"
                                            : "ID повторяется у нескольких растений"}
                            {" · растение "}
                            {issue.plantId}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {photoDiagnostics.cloudPhotoRows && (
                    <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
                      Записей в D1: {photoDiagnostics.cloudPhotoRows.totalRecords}; активных: {photoDiagnostics.cloudPhotoRows.activeRecords}; с tombstone: {photoDiagnostics.cloudPhotoRows.tombstonedRecords}.
                    </p>
                  )}
                  {photoDiagnostics.issues.length === 0 &&
                  (photoDiagnostics.requestedIssues?.length ?? 0) === 0 &&
                  !photoDiagnostics.cloudPhotoRows?.referenceCoverageLimited &&
                  !photoDiagnostics.cloudPhotoRows?.deletionStateLimited &&
                  !photoDiagnostics.requestedReferencesTruncated ? (
                    <p className="mt-1 text-xs text-emerald-700">
                      Все проверенные ссылки подтверждены сервером; покрытие диагностики полное.
                    </p>
                  ) : (
                    <>
                      <p className="mt-1 text-xs font-medium text-red-700">
                        Полная проверка не подтверждена. Проблем серверных ссылок: {photoDiagnostics.issues.length}; проблем или ограничений локальных ссылок: {photoDiagnostics.requestedIssues?.length ?? 0}.
                      </p>
                      {photoDiagnostics.issues.length > 0 && (
                        <ul className="mt-2 space-y-2">
                          {photoDiagnostics.issues.map(issue => (
                            <li key={issue.plantId + ":" + issue.photoId} className="break-all text-[11px] leading-relaxed text-muted-foreground">
                              <span className="font-medium text-foreground">{issue.photoId}</span>
                              {" · "}
                              {issue.status === "missing_photo_row"
                                ? "нет записи фотографии на сервере"
                                : issue.status === "deleted_photo_row"
                                  ? "фотография помечена удалённой"
                                  : issue.status === "missing_photo_blob"
                                    ? "в записи отсутствует бинарный файл или его размер не совпадает"
                                    : issue.status === "wrong_plant"
                                      ? "запись связана с другим растением"
                                      : "один ID указан у нескольких растений"}
                              {" · растение "}
                              {issue.plantId}
                            </li>
                          ))}
                        </ul>
                      )}
                    </>
                  )}
                  <p className="mt-2 text-[10px] text-muted-foreground">
                    Отчёт только для чтения. Автоматическое исправление и удаление данных не выполняются.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* LOCAL STORAGE */}

          <div className="mb-4 flex items-start gap-3 rounded-2xl bg-secondary p-4">
            <Database
              size={18}
              className="mt-0.5 shrink-0 text-primary"
            />

            <div>
              <p className="mb-0.5 text-sm font-medium text-foreground">
                Локальное хранилище
              </p>

              <p className="text-xs leading-relaxed text-muted-foreground">
                Растения и фотографии
                сохраняются локально
                в IndexedDB этого устройства.
                Резервную копию можно
                сохранить вручную.
              </p>
            </div>
          </div>

          {/* EXPORT */}

          <div className="mb-3 rounded-2xl border border-border bg-card p-4">
            <p className="mb-1 flex items-center gap-2 text-sm font-semibold text-foreground">
              <Download
                size={16}
                className="text-primary"
              />

              Сохранить резервную копию
            </p>

            <p className="mb-3 text-xs text-muted-foreground">
              Полная копия растений, заметок, настроек и фотографий (Blob) из IndexedDB этого устройства. Храните файл отдельно от телефона.
            </p>

            {!globalNotesReady && (
              <p role="status" className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                Экспорт временно недоступен: загружаем общие заметки, чтобы не создать неполную резервную копию.
              </p>
            )}

            <button
              type="button"
              disabled={exportLoading || !globalNotesReady}
              onClick={() => void handleExportBackup()}
              className="
                flex
                w-full
                items-center
                justify-center
                gap-2
                rounded-xl
                bg-primary
                py-3
                text-sm
                font-medium
                text-primary-foreground
                disabled:cursor-not-allowed disabled:opacity-40
              "
            >
              <Download size={16} />

              {exportLoading ? "Подготавливаем фотографии…" : "Экспортировать (" + plants.length + " растений)"}
            </button>
          </div>

          {/* IMPORT */}

          <div className="rounded-2xl border border-border bg-card p-4">
            <p className="mb-1 flex items-center gap-2 text-sm font-semibold text-foreground">
              <Upload
                size={16}
                className="text-primary"
              />

              Загрузить резервную копию
            </p>

            <p className="mb-3 text-xs text-muted-foreground">
              Импортировать ранее
              сохранённые данные PlantCare.
            </p>

            <div className="mb-3 flex gap-1 rounded-xl bg-muted p-1">
              <button
                type="button"
                onClick={() =>
                  setMergeMode("merge")
                }
                className={`
                  flex-1
                  rounded-lg
                  py-2
                  text-xs
                  font-medium
                  transition-all
                  ${
                    mergeMode === "merge"
                      ? "bg-card text-foreground shadow-sm"
                      : "text-muted-foreground"
                  }
                `}
              >
                Объединить
              </button>

              <button
                type="button"
                onClick={() =>
                  setMergeMode(
                    "replace",
                  )
                }
                className={`
                  flex-1
                  rounded-lg
                  py-2
                  text-xs
                  font-medium
                  transition-all
                  ${
                    mergeMode === "replace"
                      ? "bg-card text-foreground shadow-sm"
                      : "text-muted-foreground"
                  }
                `}
              >
                Заменить всё
              </button>
            </div>

            {mergeMode === "replace" && (
              <div className="mb-3 flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-2.5">
                <AlertTriangle
                  size={14}
                  className="mt-0.5 shrink-0 text-amber-500"
                />

                <p className="text-xs text-amber-800">
                  Растения и заметки будут заменены данными из файла. Фотографии будут заменены только если файл содержит полный фотоархив.
                </p>
              </div>
            )}

            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              onChange={handleFile}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => {
                setStatus("idle");

                fileRef.current?.click();
              }}
              className="
                flex
                w-full
                items-center
                justify-center
                gap-2
                rounded-xl
                border
                border-border
                py-3
                text-sm
                font-medium
                text-foreground
              "
            >
              <Upload size={16} />

              Выбрать файл
            </button>

            <AnimatePresence>
              {status === "success" && (
                <motion.div
                  initial={{
                    opacity: 0,
                    y: 6,
                  }}
                  animate={{
                    opacity: 1,
                    y: 0,
                  }}
                  exit={{
                    opacity: 0,
                  }}
                  className="
                    mt-3
                    flex
                    items-start
                    gap-2
                    rounded-xl
                    border
                    border-emerald-200
                    bg-emerald-50
                    p-3
                  "
                >
                  <CheckCircle2
                    size={16}
                    className="mt-0.5 shrink-0 text-emerald-600"
                  />

                  <p className="text-xs text-emerald-800">
                    {mergeMode === "merge"
                      ? "Добавлено " + importedCount + " новых растений; фотографий в файле: " + importedPhotoCount + "."
                      : "Восстановлено " + importedCount + " растений; фотографий в файле: " + importedPhotoCount + ". Старые локальные данные заменены."}
                    {!photosIncluded && " Внимание: в старом файле не было бинарных фотографий."}
                  </p>
                </motion.div>
              )}

              {status === "success" && errorMsg && (
                <p role="status" className="mt-2 text-xs leading-relaxed text-amber-800">{errorMsg}</p>
              )}

              {status === "error" && (
                <motion.div
                  initial={{
                    opacity: 0,
                    y: 6,
                  }}
                  animate={{
                    opacity: 1,
                    y: 0,
                  }}
                  exit={{
                    opacity: 0,
                  }}
                  className="
                    mt-3
                    flex
                    items-start
                    gap-2
                    rounded-xl
                    border
                    border-red-200
                    bg-red-50
                    p-3
                  "
                >
                  <AlertTriangle
                    size={16}
                    className="mt-0.5 shrink-0 text-red-500"
                  />

                  <p className="text-xs text-red-800">
                    {errorMsg}
                  </p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </motion.div>
    </div>
  );
}