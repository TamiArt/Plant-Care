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

/**
 * Returns the most recent valid watering date.
 * The history is normally chronological, but imported/merged records
 * are normalized defensively so an older last array item cannot win.
 */
export function getLastWateredAt(
  history: string[],
): number | null {
  let latest: number | null = null;

  for (const value of history) {
    const timestamp = Date.parse(value);

    if (
      Number.isFinite(timestamp) &&
      (latest === null || timestamp > latest)
    ) {
      latest = timestamp;
    }
  }

  return latest;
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
    .filter(item =>
      matchesPlantSearch(item, query),
    )
    .sort(comparePlantsByWatering);
}
