import { getLastWateredDate, getWateringStatus } from "./watering";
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
 * Sorts by the actual watering deadline, not by the last watering date.
 * The most overdue plants come first; plants with the longest time remaining
 * are placed last. Never-watered plants are treated as due today by the
 * watering model and are only a tie-breaker for other due-today plants.
 */
export function comparePlantsByWatering(
  first: PlantListItem,
  second: PlantListItem,
  now: number = Date.now(),
): number {
  const firstDaysUntil = getWateringStatus(first.plant, now).daysUntil;
  const secondDaysUntil = getWateringStatus(second.plant, now).daysUntil;
  const byDeadline = firstDaysUntil - secondDaysUntil;
  if (byDeadline !== 0) return byDeadline;

  const firstWateredAt = getLastWateredAt(first.plant.wateringHistory);
  const secondWateredAt = getLastWateredAt(second.plant.wateringHistory);
  if (firstWateredAt === null && secondWateredAt !== null) return -1;
  if (firstWateredAt !== null && secondWateredAt === null) return 1;

  return comparePlantsByName(first, second);
}

export function filterAndSortPlants(
  items: PlantListItem[],
  query: string,
  now: number = Date.now(),
): PlantListItem[] {
  return items
    .filter(item => matchesPlantSearch(item, query))
    .sort((first, second) => comparePlantsByWatering(first, second, now));
}
