import { CATALOG, type CatalogPlant } from "../features/catalog";
import type { PlantDisplay, UserPlant } from "../features/garden";

export function resolvePlantDisplay(plant: UserPlant): PlantDisplay {
  if (plant.catalogId) {
    const catalogPlant = CATALOG.find(item => item.id === plant.catalogId);
    if (catalogPlant) {
      return {
        name: catalogPlant.name,
        latinName: catalogPlant.latinName,
        emoji: catalogPlant.emoji,
        needsMisting: catalogPlant.needsMisting,
        tags: catalogPlant.tags,
      };
    }
  }

  return {
    name: plant.customName || "Моё растение",
    latinName: plant.customLatinName || "",
    emoji: plant.customEmoji || "🌿",
    needsMisting: false,
    tags: [],
  };
}

export function resolvePlantPresentation(plant: UserPlant) {
  const catalogPlant: CatalogPlant | null = plant.catalogId
    ? CATALOG.find(item => item.id === plant.catalogId) ?? null
    : null;

  return {
    display: resolvePlantDisplay(plant),
    catalogPlant,
  };
}
