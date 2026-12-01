import type { Dispatch, SetStateAction } from "react";
import { BottomNav } from "./components/BottomNav";
import { GlobalNotesScreen, useGlobalCareNotes } from "./components/GlobalNotesScreen";
import { AddScreen, CatalogScreen, type CatalogPlant } from "../features/catalog";
import { ChecklistScreen, getSeasonLabel } from "../features/care";
import { PlantsScreen, type PlantPresentation, useGarden, type PreparedPhoto, type UserPlant } from "../features/garden";
import type { Tab } from "./navigation";

interface AppMainContentProps {
  tab: Tab;
  setTab: Dispatch<SetStateAction<Tab>>;
  garden: ReturnType<typeof useGarden>;
  globalCareNotes: ReturnType<typeof useGlobalCareNotes>;
  resolvePresentation: (plant: UserPlant) => PlantPresentation;
  handleWater: (plantId: string) => Promise<unknown>;
  requireAuthForAdd: () => boolean;
  setUserDetail: Dispatch<SetStateAction<UserPlant | null>>;
  setDataSheetOpen: Dispatch<SetStateAction<boolean>>;
  setPendingPhoto: Dispatch<SetStateAction<PreparedPhoto | null>>;
  setCatalogDetail: Dispatch<SetStateAction<CatalogPlant | null>>;
  setCustomPlantOpen: Dispatch<SetStateAction<boolean>>;
}

export function AppMainContent({
  tab,
  setTab,
  garden,
  globalCareNotes,
  resolvePresentation,
  handleWater,
  requireAuthForAdd,
  setUserDetail,
  setDataSheetOpen,
  setPendingPhoto,
  setCatalogDetail,
  setCustomPlantOpen,
}: AppMainContentProps) {
  const homeCount = garden.plants.filter(plant => plant.location === "home").length;
  const gardenCount = garden.plants.filter(plant => plant.location === "outdoor").length;

  const sharedScreenProps = {
    seasonLabel: getSeasonLabel(new Date().getMonth() + 1),
    resolvePresentation,
    onWater: (plant: UserPlant) => {
      void handleWater(plant.id);
    },
    onMist: (id: string) => {
      void garden.mistPlant(id);
    },
    onOpen: setUserDetail,
    onGoCatalog: () => setTab("catalog"),
    onOpenData: () => setDataSheetOpen(true),
  };

  return (
    <>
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
            onSelect={cp => {
              setPendingPhoto(null);
              setCatalogDetail(cp);
            }}
          />
        )}
        {!garden.isLoading && tab === "checklist" && <ChecklistScreen />}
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
              if (!requireAuthForAdd()) return;
              setPendingPhoto(photo);
              setCatalogDetail(cp);
            }}
            onAddCustom={photo => {
              if (!requireAuthForAdd()) return;
              setPendingPhoto(photo);
              setCustomPlantOpen(true);
            }}
          />
        )}
      </div>
      {!garden.isLoading && (
        <BottomNav
          active={tab}
          onChange={nextTab => {
            if (nextTab === "add" && !requireAuthForAdd()) return;
            setTab(nextTab);
          }}
          homeCount={homeCount}
          gardenCount={gardenCount}
        />
      )}
    </>
  );
}
