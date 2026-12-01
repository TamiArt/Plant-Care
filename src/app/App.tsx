import { useCallback, useState } from "react";
import { Bot } from "lucide-react";
import { BottomNav } from "./components/BottomNav";
import { GlobalNotesScreen, useGlobalCareNotes } from "./components/GlobalNotesScreen";
import { getInitialTab, type Tab } from "./navigation";
import { PwaStatus, usePwa } from "../features/pwa";
import {
  PlantsScreen,
  CustomPlantModal,
  DeletePlantConfirm,
  EditPlantModal,
  UserPlantSheet,
  useGarden,
  type CustomPlantSubmitData,
  type PlantDisplay,
  type PlantLocation,
  type PreparedPhoto,
  type UserPlant,
} from "../features/garden";
import {
  AddScreen,
  CatalogScreen,
  CATALOG,
  toExternalTaxon,
  type CatalogPlant,
} from "../features/catalog";
import {
  ChecklistScreen,
  getSeasonLabel,
} from "../features/care";
import {
  type AssistantContext,
} from "../features/assistant";
import {
} from "../features/backup";
import {
  useAuth,
} from "../features/auth";
import {
  toggleChecklistLine,
} from "../features/garden/noteUtils";
import {
  useGardenAutoSync,
} from "../features/garden/hooks/useGardenAutoSync";
function resolvePlantDisplay(up: UserPlant): PlantDisplay {
  if (up.catalogId) {
    const cp = CATALOG.find(c => c.id === up.catalogId);
    if (cp) {
      return {
        name: cp.name,
        latinName: cp.latinName,
        emoji: cp.emoji,
        needsMisting: cp.needsMisting,
        tags: cp.tags,
      };
    }
  }
  return {
    name: up.customName || "Моё растение",
    latinName: up.customLatinName || "",
    emoji: up.customEmoji || "🌿",
    needsMisting: false,
    tags: [],
  };
}
function resolvePlantPresentation(plant: UserPlant) {
  return {
    display: resolvePlantDisplay(plant),
    catalogPlant: plant.catalogId
      ? CATALOG.find(item => item.id === plant.catalogId) ?? null
      : null,
  };
}
export default function App() {
  const garden = useGarden();
  const globalCareNotes = useGlobalCareNotes();
  const auth = useAuth();
  const {
    syncNow,
    initialSyncReady,
  } = useGardenAutoSync({
    userId:
      auth.user?.id ??
      null,
    authLoading:
      auth.isLoading,
    gardenLoading:
      garden.isLoading,
    syncWithCloud:
      garden.syncWithCloud,
  });
const {
  canInstall,
  install,
  closeInstall,
  isOnline,
  offlineReady,
  updateAvailable,
  applyUpdate
} = usePwa();
  const [tab, setTab] = useState<Tab>(() =>
    getInitialTab(window.location.search)
  );
  const [catalogDetail, setCatalogDetail] =
    useState<CatalogPlant | null>(null);
  const [addToGarden, setAddToGarden] =
    useState<CatalogPlant | null>(null);
  const [pendingPhoto, setPendingPhoto] =
    useState<PreparedPhoto | null>(null);
  const [customPlantOpen, setCustomPlantOpen] =
    useState(false);
  const [userDetail, setUserDetail] =
    useState<UserPlant | null>(null);
  const [editTarget, setEditTarget] =
    useState<UserPlant | null>(null);
  const [deleteTarget, setDeleteTarget] =
    useState<UserPlant | null>(null);
  const [dataSheetOpen, setDataSheetOpen] =
    useState(false);
  const [authSheetOpen, setAuthSheetOpen] =
  useState(false);
  const [authNotice, setAuthNotice] =
    useState<string | null>(null);
  const [aiOpen, setAiOpen] =
    useState(false);
  const [aiContext, setAiContext] =
    useState<AssistantContext | undefined>();
  const homeCount = garden.plants.filter(
    plant => plant.location === "home"
  ).length;
  const gardenCount = garden.plants.filter(
    plant => plant.location === "outdoor"
  ).length;
  const liveDetail = userDetail
    ? garden.plants.find(
        plant => plant.id === userDetail.id
      ) ?? userDetail
    : null;
  const requireAuthForAdd = useCallback(() => {
    if (auth.isAuthenticated) {
      return true;
    }
    setAuthNotice(
      "Пожалуйста, войдите или зарегистрируйтесь, чтобы добавить растение.",
    );
    setAuthSheetOpen(true);
    return false;
  }, [auth.isAuthenticated]);
  const handleConfirmAdd = useCallback(
    async (
      nickname: string,
      interval: number,
      location: PlantLocation,
    ): Promise<boolean> => {
      if (!addToGarden) {
        return false;
      }
      if (!requireAuthForAdd()) {
        return false;
      }
      const result = await garden.addPlant({
        catalogId:
          addToGarden.source === "gbif"
            ? null
            : addToGarden.id,
        nickname,
        wateringInterval: interval,
        photo: pendingPhoto,
        location,
        extra:
          addToGarden.source === "gbif"
            ? {
                customName: addToGarden.name,
                customLatinName:
                  addToGarden.latinName,
                customDescription:
                  addToGarden.description,
                customEmoji: addToGarden.emoji,
                externalTaxon:
                  toExternalTaxon(addToGarden),
              }
            : {},
      });
      if (!result.ok) {
        return false;
      }
      setAddToGarden(null);
      setCatalogDetail(null);
      setPendingPhoto(null);
      setTab(
        location === "home"
          ? "home"
          : "garden",
      );
      return true;
    },
    [
      addToGarden,
      garden,
      pendingPhoto,
      requireAuthForAdd,
    ],
  );
  const handleConfirmCustom = useCallback(
    async (
      data: CustomPlantSubmitData,
    ): Promise<boolean> => {
      if (!requireAuthForAdd()) {
        return false;
      }
      const result = await garden.addPlant({
        catalogId: null,
        nickname: data.nickname,
        wateringInterval:
          data.wateringInterval,
        location: data.location,
        photo: data.photo,
        extra: {
          customName: data.customName,
          customLatinName:
            data.customLatinName,
          customDescription:
            data.customDescription,
          customEmoji: data.customEmoji,
        },
      });
      if (!result.ok) {
        return false;
      }
      setCustomPlantOpen(false);
      setPendingPhoto(null);
      setTab(
        data.location === "home"
          ? "home"
          : "garden",
      );
      return true;
    },
    [garden, requireAuthForAdd],
  );
  const handleWater = useCallback(
    async (plantId: string) => {
      const result = await garden.waterPlant(plantId);

      // Persist locally first, then request immediate cloud sync.
      // A failed sync is retried by the existing background sync flow.
      if (result.ok && auth.isAuthenticated) {
        void syncNow();
      }

      return result;
    },
    [garden.waterPlant, auth.isAuthenticated, syncNow],
  );

  const sharedScreenProps = {
    seasonLabel:
      getSeasonLabel(
        new Date().getMonth() + 1
      ),
    resolvePresentation:
      resolvePlantPresentation,
    onWater:
      (plant: UserPlant) =>
        handleWater(plant.id),
    onMist:
      (id: string) =>
        garden.mistPlant(id),
    onOpen:
      setUserDetail,
    onGoCatalog:
      () => setTab("catalog"),
    onOpenData:
      () => setDataSheetOpen(true),
  };
    return (
    <div className="app-shell relative flex h-full w-full flex-col overflow-hidden bg-background">
<PwaStatus
  canInstall={canInstall}
  isOnline={isOnline}
  offlineReady={offlineReady}
  updateAvailable={updateAvailable}
  storageError={garden.storageError}
  onInstall={install}
  onUpdate={applyUpdate}
  closeInstall={closeInstall}
/>
      {!initialSyncReady && !garden.isLoading && auth.isAuthenticated && (
        <div role="status" className="pointer-events-none absolute left-1/2 top-3 z-[100] -translate-x-1/2 rounded-full border border-border bg-card/95 px-3 py-1.5 text-xs text-muted-foreground shadow-sm">
          Синхронизация в фоне…
        </div>
      )}
      <div className="flex-1 overflow-hidden">
        {!garden.isLoading && tab === "home" && (
          <PlantsScreen
            location="home"
            plants={garden.plants}
            {...sharedScreenProps}
          />
        )}
        {!garden.isLoading && tab === "garden" && (
          <PlantsScreen
            location="outdoor"
            plants={garden.plants}
            {...sharedScreenProps}
          />
        )}
        {!garden.isLoading && tab === "catalog" && (
          <CatalogScreen
            onSelect={(cp) => {
              setPendingPhoto(null);
              setCatalogDetail(cp);
            }}
          />
        )}
        {!garden.isLoading && tab === "checklist" && (
          <ChecklistScreen />
        )}
        {!garden.isLoading && tab === "notes" && (
          <GlobalNotesScreen
            notes={globalCareNotes.notes}
            ready={globalCareNotes.ready}
            error={globalCareNotes.error}
            onAdd={globalCareNotes.addNote}
            onUpdate={globalCareNotes.updateNote}
            onDelete={globalCareNotes.deleteNote}
          />
        )}
        {!garden.isLoading && tab === "add" && (
          <AddScreen
            onSelectCatalog={(cp, photo) => {
              if (!requireAuthForAdd()) {
                return;
              }
              setPendingPhoto(photo);
              setCatalogDetail(cp);
            }}
            onAddCustom={(photo) => {
              if (!requireAuthForAdd()) {
                return;
              }
              setPendingPhoto(photo);
              setCustomPlantOpen(true);
            }}
          />
        )}
      </div>
      {!garden.isLoading && <BottomNav
        active={tab}
        onChange={(nextTab) => {
          if (
            nextTab === "add" &&
            !requireAuthForAdd()
          ) {
            return;
          }
          setTab(nextTab);
        }}
        homeCount={homeCount}
        gardenCount={gardenCount}
      />}
      {!garden.isLoading && !aiOpen && (
        <button
          onClick={() => {
            if (liveDetail) {
              const display =
                resolvePlantDisplay(liveDetail);
              setAiContext({
                name: display.name,
                latinName: display.latinName,
                wateringInterval:
                  liveDetail.wateringInterval,
                description:
                  liveDetail.customDescription,
              });
            } else {
              setAiContext(undefined);
            }
            setAiOpen(true);
          }}
          aria-label="Открыть ИИ Садовода"
          title="ИИ Садовод"
          className="absolute bottom-20 right-4 z-[60] flex h-12 w-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xl ring-4 ring-background/80 transition-transform active:scale-95"
          style={{
            bottom:
              "calc(5rem + env(safe-area-inset-bottom))",
          }}
        >
          <Bot size={21} />
        </button>
      )}
      <AppOverlays
        tab={tab}
        setTab={setTab}
        garden={garden}
        auth={auth}
        globalCareNotes={globalCareNotes}
        catalogDetail={catalogDetail}
        setCatalogDetail={setCatalogDetail}
        addToGarden={addToGarden}
        setAddToGarden={setAddToGarden}
        pendingPhoto={pendingPhoto}
        setPendingPhoto={setPendingPhoto}
        customPlantOpen={customPlantOpen}
        setCustomPlantOpen={setCustomPlantOpen}
        liveDetail={liveDetail}
        setUserDetail={setUserDetail}
        editTarget={editTarget}
        setEditTarget={setEditTarget}
        deleteTarget={deleteTarget}
        setDeleteTarget={setDeleteTarget}
        dataSheetOpen={dataSheetOpen}
        setDataSheetOpen={setDataSheetOpen}
        authSheetOpen={authSheetOpen}
        setAuthSheetOpen={setAuthSheetOpen}
        authNotice={authNotice}
        setAuthNotice={setAuthNotice}
        aiOpen={aiOpen}
        setAiOpen={setAiOpen}
        aiContext={aiContext}
        setAiContext={setAiContext}
        requireAuthForAdd={requireAuthForAdd}
        handleConfirmAdd={handleConfirmAdd}
        handleConfirmCustom={handleConfirmCustom}
        handleWater={handleWater}
        resolvePlantDisplay={resolvePlantDisplay}
        syncNow={syncNow}
      />
    </div>
  );
}
