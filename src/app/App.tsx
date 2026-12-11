import { useCallback, useEffect, useState } from "react";
import { getSeasonLabel } from "../features/care";
import { useGlobalCareNotes } from "./components/GlobalNotesScreen";
import { getInitialTab, type Tab } from "./navigation";
import {
  useGarden,
  type CustomPlantSubmitData,
  type PlantLocation,
  type PreparedPhoto,
  type UserPlant,
} from "../features/garden";
import {
  toExternalTaxon,
  type CatalogPlant,
} from "../features/catalog";
import {
  type AssistantContext,
} from "../features/assistant";
import {
  useAuth,
} from "../features/auth";
import { useGardenAutoSync } from "../features/garden/hooks/useGardenAutoSync";
import { AppOverlays } from "./AppOverlays";
import { AssistantLauncher } from "./components/AssistantLauncher";
import { AppMainContent } from "./AppMainContent";
import { AppPwaStatus } from "./AppPwaStatus";
import { resolvePlantDisplay, resolvePlantPresentation } from "./plantPresentation";
export default function App() {
  const garden = useGarden();
  const auth = useAuth();
  const {
    syncNow,
    initialSyncReady,
    accountMismatch,
    accountOwnershipNeedsConfirmation,
    confirmAccountOwnership,
  } = useGardenAutoSync({
    userId:
      auth.user?.id ??
      null,
    authLoading:
      auth.isLoading,
    gardenLoading:
      garden.isLoading,
    localChangeVersion:
      garden.localChangeVersion,
    syncWithCloud:
      garden.syncWithCloud,
    refreshFromCloud:
      garden.refreshFromCloud,
  });
  const globalCareNotes = useGlobalCareNotes(
    auth.user?.id ?? null,
    initialSyncReady,
    accountMismatch,
    accountOwnershipNeedsConfirmation,
  );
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

  useEffect(() => {
    if (accountOwnershipNeedsConfirmation || accountMismatch) {
      setDataSheetOpen(true);
    }
  }, [accountMismatch, accountOwnershipNeedsConfirmation]);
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

      // A successful local mutation increments localChangeVersion.
      // The event-driven sync hook sends it once; failures are not polled.
      return result;
    },
    [garden.waterPlant],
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
<AppPwaStatus storageError={garden.storageError} />
      <AppMainContent
        tab={tab}
        setTab={setTab}
        garden={garden}
        globalCareNotes={globalCareNotes}
        resolvePresentation={resolvePlantPresentation}
        handleWater={handleWater}
        requireAuthForAdd={requireAuthForAdd}
        setUserDetail={setUserDetail}
        setDataSheetOpen={setDataSheetOpen}
        setPendingPhoto={setPendingPhoto}
        setCatalogDetail={setCatalogDetail}
        setCustomPlantOpen={setCustomPlantOpen}
      />
      <AssistantLauncher
        isLoading={garden.isLoading}
        isOpen={aiOpen}
        plant={liveDetail}
        setIsOpen={setAiOpen}
        setContext={setAiContext}
      />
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
        accountMismatch={accountMismatch}
        accountOwnershipNeedsConfirmation={accountOwnershipNeedsConfirmation}
        confirmAccountOwnership={confirmAccountOwnership}
      />
    </div>
  );
}
