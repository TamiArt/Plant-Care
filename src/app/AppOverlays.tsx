import type { Dispatch, SetStateAction } from "react";
import { AnimatePresence } from "motion/react";
import {
  CustomPlantModal,
  DeletePlantConfirm,
  EditPlantModal,
  UserPlantSheet,
  type CustomPlantSubmitData,
  type EditPlantSaveData,
  type PlantDisplay,
  type PreparedPhoto,
  type UserPlant,
  useGarden,
} from "../features/garden";
import {
  AddToGardenModal,
  CatalogDetailSheet,
  CATALOG,
  type CatalogPlant,
} from "../features/catalog";
import { AiAssistantSheet, type AssistantContext } from "../features/assistant";
import { DataSheet, DEFAULT_SETTINGS } from "../features/backup";
import { AuthSheet, useAuth } from "../features/auth";
import { toggleChecklistLine } from "../features/garden/noteUtils";
import { isWinterMonth } from "../features/care";
import { useGlobalCareNotes } from "./components/GlobalNotesScreen";
import { performSafeLogout } from "./safeLogout";
import type { Tab } from "./navigation";

interface AppOverlayProps {
  tab: Tab;
  setTab: Dispatch<SetStateAction<Tab>>;
  garden: ReturnType<typeof useGarden>;
  auth: ReturnType<typeof useAuth>;
  globalCareNotes: ReturnType<typeof useGlobalCareNotes>;
  catalogDetail: CatalogPlant | null;
  setCatalogDetail: Dispatch<SetStateAction<CatalogPlant | null>>;
  addToGarden: CatalogPlant | null;
  setAddToGarden: Dispatch<SetStateAction<CatalogPlant | null>>;
  pendingPhoto: PreparedPhoto | null;
  setPendingPhoto: Dispatch<SetStateAction<PreparedPhoto | null>>;
  customPlantOpen: boolean;
  setCustomPlantOpen: Dispatch<SetStateAction<boolean>>;
  liveDetail: UserPlant | null;
  setUserDetail: Dispatch<SetStateAction<UserPlant | null>>;
  editTarget: UserPlant | null;
  setEditTarget: Dispatch<SetStateAction<UserPlant | null>>;
  deleteTarget: UserPlant | null;
  setDeleteTarget: Dispatch<SetStateAction<UserPlant | null>>;
  dataSheetOpen: boolean;
  setDataSheetOpen: Dispatch<SetStateAction<boolean>>;
  authSheetOpen: boolean;
  setAuthSheetOpen: Dispatch<SetStateAction<boolean>>;
  authNotice: string | null;
  setAuthNotice: Dispatch<SetStateAction<string | null>>;
  aiOpen: boolean;
  setAiOpen: Dispatch<SetStateAction<boolean>>;
  aiContext: AssistantContext | undefined;
  setAiContext: Dispatch<SetStateAction<AssistantContext | undefined>>;
  requireAuthForAdd: () => boolean;
  handleConfirmAdd: (nickname: string, interval: number, location: "home" | "outdoor") => Promise<boolean>;
  handleConfirmCustom: (data: CustomPlantSubmitData) => Promise<boolean>;
  handleWater: (plantId: string) => Promise<unknown>;
  resolvePlantDisplay: (plant: UserPlant) => PlantDisplay;
  syncNow: () => Promise<{ ok: boolean; error?: string }>;
  accountMismatch: boolean;
  accountOwnershipNeedsConfirmation: boolean;
  confirmAccountOwnership: () => Promise<boolean>;
}

export function AppOverlays(props: AppOverlayProps) {
  const {
    tab, setTab, garden, auth, globalCareNotes,
    catalogDetail, setCatalogDetail, addToGarden, setAddToGarden,
    pendingPhoto, setPendingPhoto, customPlantOpen, setCustomPlantOpen,
    liveDetail, setUserDetail, editTarget, setEditTarget,
    deleteTarget, setDeleteTarget, dataSheetOpen, setDataSheetOpen,
    authSheetOpen, setAuthSheetOpen, authNotice, setAuthNotice,
    aiOpen, setAiOpen, aiContext, setAiContext,
    requireAuthForAdd, handleConfirmAdd, handleConfirmCustom,
    handleWater, resolvePlantDisplay, syncNow, accountMismatch,
    accountOwnershipNeedsConfirmation, confirmAccountOwnership,
  } = props;

  return (
    <AnimatePresence>
      {!garden.isLoading && catalogDetail && !addToGarden && (
        <CatalogDetailSheet
          key="cat-detail"
          cp={catalogDetail}
          onClose={() => {
            setCatalogDetail(null);
            setPendingPhoto(null);
          }}
          onAddToGarden={() => {
            if (!requireAuthForAdd()) return;
            setAddToGarden(catalogDetail);
          }}
        />
      )}
      {!garden.isLoading && addToGarden && (
        <AddToGardenModal
          key="add-modal"
          cp={addToGarden}
          photo={pendingPhoto}
          defaultWateringInterval={
            isWinterMonth(new Date().getMonth() + 1)
              ? addToGarden.watering.winter
              : addToGarden.watering.summer
          }
          defaultLocation={tab === "garden" ? "outdoor" : "home"}
          onConfirm={handleConfirmAdd}
          onClose={() => setAddToGarden(null)}
        />
      )}
      {!garden.isLoading && customPlantOpen && (
        <CustomPlantModal
          key="custom-plant"
          defaultLocation={tab === "garden" ? "outdoor" : "home"}
          initialPhoto={pendingPhoto}
          onConfirm={handleConfirmCustom}
          onClose={() => {
            setCustomPlantOpen(false);
            setPendingPhoto(null);
          }}
        />
      )}
      {!garden.isLoading && liveDetail && (
        <UserPlantSheet
          key="user-detail"
          up={liveDetail}
          display={resolvePlantDisplay(liveDetail)}
          catalogPlant={
            liveDetail.catalogId
              ? CATALOG.find(plant => plant.id === liveDetail.catalogId) ?? null
              : null
          }
          difficulty={
            liveDetail.catalogId
              ? CATALOG.find(plant => plant.id === liveDetail.catalogId)?.difficulty
              : undefined
          }
          onClose={() => setUserDetail(null)}
          onEdit={() => setEditTarget(liveDetail)}
          onRemove={() => setDeleteTarget(liveDetail)}
          onWater={() => handleWater(liveDetail.id)}
          onMist={() => garden.mistPlant(liveDetail.id)}
          onFertilize={() => garden.fertilizePlant(liveDetail.id)}
          onMoveLocation={location => garden.updatePlant(liveDetail.id, { location })}
          onAddNote={(content, eventDate) => garden.addNote(liveDetail.id, content, eventDate)}
          onDeleteNote={noteId => garden.deleteNote(liveDetail.id, noteId)}
          onToggleNoteItem={(noteId, lineIndex) => {
            const note = liveDetail.notes.find(item => item.id === noteId);
            if (note) {
              garden.updateNote(
                liveDetail.id,
                noteId,
                toggleChecklistLine(note.content, lineIndex),
              );
            }
          }}
          onAddReminder={(title, date) => garden.addReminder(liveDetail.id, title, date)}
          onToggleReminder={id => garden.toggleReminder(liveDetail.id, id)}
          onDeleteReminder={id => garden.deleteReminder(liveDetail.id, id)}
          onMakePrimaryPhoto={photoId => {
            void garden.updatePlant(liveDetail.id, { photoId });
          }}
        />
      )}
      {!garden.isLoading && editTarget && (
        <EditPlantModal
          key="edit-plant"
          up={garden.plants.find(plant => plant.id === editTarget.id) ?? editTarget}
          catalogPlant={
            editTarget.catalogId
              ? CATALOG.find(plant => plant.id === editTarget.catalogId) ?? null
              : null
          }
          onSave={async ({
            changes, photo, removePhoto, gallery, primaryPhotoIndex,
          }: EditPlantSaveData) => {
            const result = await garden.updatePlant(editTarget.id, changes, {
              photo, removePhoto, gallery, primaryPhotoIndex,
            });
            return result.ok;
          }}
          onClose={() => setEditTarget(null)}
        />
      )}
      {!garden.isLoading && deleteTarget && (
        <DeletePlantConfirm
          key="delete-plant"
          name={deleteTarget.nickname}
          onClose={() => setDeleteTarget(null)}
          onConfirm={() => {
            void (async () => {
              const result = await garden.removePlant(deleteTarget.id);
              if (result.ok) {
                setDeleteTarget(null);
                setEditTarget(null);
                setUserDetail(null);
              }
            })();
          }}
        />
      )}
      {!garden.isLoading && aiOpen && (
        <AiAssistantSheet
          key="ai-sheet"
          context={aiContext}
          onClose={() => {
            setAiOpen(false);
            setAiContext(undefined);
          }}
        />
      )}
      {!garden.isLoading && dataSheetOpen && (
        <DataSheet
          key="data-sheet"
          plants={garden.plants}
          globalNotes={globalCareNotes.notes}
          globalNotesReady={globalCareNotes.ready}
          settings={{ ...DEFAULT_SETTINGS, lastActiveTab: tab }}
          authUser={auth.user}
          authLoading={auth.isLoading}
          authError={auth.error}
          accountMismatch={accountMismatch}
          accountOwnershipNeedsConfirmation={accountOwnershipNeedsConfirmation}
          onConfirmAccountOwnership={confirmAccountOwnership}
          syncStatus={globalCareNotes.error && garden.syncStatus !== "syncing" ? "error" : garden.syncStatus}
          syncError={garden.syncError ?? globalCareNotes.error}
          lastSyncedAt={garden.lastSyncedAt}
          onSync={async () => {
            const [gardenResult, notesSynced] = await Promise.all([
              syncNow(),
              globalCareNotes.syncCloud(),
            ]);
            return gardenResult.ok && notesSynced
              ? gardenResult
              : {
                  ok: false,
                  error: gardenResult.error ?? globalCareNotes.error ?? "Не удалось синхронизировать все данные.",
                };
          }}
          onOpenAuth={() => {
            setAuthNotice(null);
            setDataSheetOpen(false);
            setAuthSheetOpen(true);
          }}
          onLogout={async () => {
            const result = await performSafeLogout({
              gardenSyncStatus: garden.syncStatus,
              preserveLocalData: accountMismatch || accountOwnershipNeedsConfirmation,
              globalNotesReady: globalCareNotes.ready,
              syncGlobalNotes: globalCareNotes.syncCloud,
              logout: auth.logout,
              clearGarden: garden.clearGarden,
              clearGlobalNotes: globalCareNotes.clearLocalNotes,
            });
            if (!result.ok) return result;

            setUserDetail(null);
            setEditTarget(null);
            setDeleteTarget(null);
            setTab("home");
            setDataSheetOpen(false);
            return { ok: true };
          }}
          onImport={async (plants, importedSettings, mode, importedGlobalNotes, photos, photosComplete) => {
            const result = await garden.importBackup(plants, photos, mode, photosComplete);
            if (!result.ok) throw new Error(result.error ?? "Не удалось восстановить резервную копию.");

            if (importedGlobalNotes) {
              const notesSaved = await globalCareNotes.replaceNotes(importedGlobalNotes, mode);
              if (!notesSaved) {
                throw new Error("Растения и фотографии сохранены локально, но не удалось сохранить общие заметки.");
              }
              const notesConfirmed = await globalCareNotes.syncCloud();
              if (!notesConfirmed) {
                throw new Error("Растения и фотографии сохранены локально, но сервер не подтвердил общие заметки. Повторите синхронизацию позже.");
              }
            }

            // Wait for server acknowledgement of plant metadata and photo Blob uploads.
            const cloudSync = await syncNow();
            if (!cloudSync.ok) {
              throw new Error("Архив сохранён на этом устройстве, но облако не подтвердило синхронизацию сада: " + (cloudSync.error ?? "неизвестная ошибка") + ". Локальные данные сохранены; повторите синхронизацию позже.");
            }

            if (mode === "replace" && importedSettings) {
              setTab(importedSettings.lastActiveTab);
            }
          }}
          onClose={() => setDataSheetOpen(false)}
        />
      )}
      {authSheetOpen && (
        <AuthSheet
          key="auth-sheet"
          notice={authNotice}
          onLogin={auth.login}
          onRegister={auth.register}
          onClose={() => {
            setAuthSheetOpen(false);
            if (!authNotice) setDataSheetOpen(true);
            setAuthNotice(null);
          }}
        />
      )}
    </AnimatePresence>
  );
}
