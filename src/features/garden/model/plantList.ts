import { getLastWateredDate } from "./watering";
import type {
  PlantDisplay,
  UserPlant,
} from "../types";

export interface PlantListItem {
  plant: UserPlant;
  display: PlantDisplay;
}

const russianCollator =
  new Intl.Collator("ru", {
    sensitivity: "base",
    numeric: true,
  });

function normalizeSearch(
  value: string,
): string {
  return value
    .trim()
    .toLocaleLowerCase("ru-RU");
}

/** Returns the timestamp used by the shared watering model. */
export function getLastWateredAt(
  history: string[],
): number | null {
  const date = getLastWateredDate(history);
  if (!date) return null;
  const timestamp = Date.parse(date);
  return Number.isFinite(timestamp) ? timestamp : null;
}

export function matchesPlantSearch(
  item: PlantListItem,
  query: string,
): boolean {
  const normalized =
    normalizeSearch(query);

  if (!normalized) {
    return true;
  }

  return [
    item.display.name,
    item.plant.nickname,
    item.display.latinName,
  ].some(value =>
    normalizeSearch(value)
      .includes(normalized),
  );
}

export function comparePlantsByName(
  first: PlantListItem,
  second: PlantListItem,
): number {
  const byRussianName =
    russianCollator.compare(
      first.display.name,
      second.display.name,
    );

  if (byRussianName !== 0) {
    return byRussianName;
  }

  return russianCollator.compare(
    first.plant.nickname,
    second.plant.nickname,
  );
}

/**
 * Automatic watering priority:
 * never-watered plants first, then oldest watering date to newest.
 * Name is only a deterministic tie-breaker.
 */
export function comparePlantsByWatering(
  first: PlantListItem,
  second: PlantListItem,
): number {
  const firstWateredAt =
    getLastWateredAt(first.plant.wateringHistory);
  const secondWateredAt =
    getLastWateredAt(second.plant.wateringHistory);

  if (firstWateredAt === null && secondWateredAt !== null) {
    return -1;
  }

  if (firstWateredAt !== null && secondWateredAt === null) {
    return 1;
  }

  if (
    firstWateredAt !== null &&
    secondWateredAt !== null &&
    firstWateredAt !== secondWateredAt
  ) {
    return firstWateredAt - secondWateredAt;
  }

  return comparePlantsByName(first, second);
}

export function filterAndSortPlants(
  items: PlantListItem[],
  query: string,
): PlantListItem[] {
  return items
    .filter(item => matchesPlantSearch(item, query))
    .map((item, index) => ({
      item,
      index,
      lastWateredAt: getLastWateredAt(item.plant.wateringHistory),
    }))
    .sort((first, second) => {
      if (first.lastWateredAt === null && second.lastWateredAt !== null) {
        return -1;
      }
      if (first.lastWateredAt !== null && second.lastWateredAt === null) {
        return 1;
      }
      if (
        first.lastWateredAt !== null &&
        second.lastWateredAt !== null &&
        first.lastWateredAt !== second.lastWateredAt
      ) {
        return first.lastWateredAt - second.lastWateredAt;
      }

      return comparePlantsByName(first.item, second.item) || first.index - second.index;
    })
    .map(entry => entry.item);
}
