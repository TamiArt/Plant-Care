import assert from "node:assert/strict";
import test from "node:test";

import {
  filterAndSortPlants,
  getLastWateredAt,
  matchesPlantSearch,
} from "../src/features/garden/model/plantList.ts";
import type {
  PlantDisplay,
  UserPlant,
} from "../src/features/garden/types.ts";

function item(
  id: string,
  russianName: string,
  nickname: string,
  wateringHistory: string[],
) {
  const plant = {
    id,
    nickname,
    wateringHistory,
  } as UserPlant;

  const display: PlantDisplay = {
    name: russianName,
    latinName: `${russianName} latin`,
    emoji: "🌿",
    needsMisting: false,
    tags: [],
  };

  return { plant, display };
}

test(
  "searches by Russian name, nickname and Latin name",
  () => {
    const monstera = item(
      "1",
      "Монстера",
      "Маша",
      [],
    );

    assert.equal(matchesPlantSearch(monstera, "монс"), true);
    assert.equal(matchesPlantSearch(monstera, "маша"), true);
    assert.equal(matchesPlantSearch(monstera, "latin"), true);
  },
);

test(
  "watering priority puts never-watered plants first, then oldest watering first",
  () => {
    const result = filterAndSortPlants(
      [
        item("fresh", "Фикус", "Свежий", ["2026-11-30"]),
        item("old", "Азалия", "Давно не поливали", ["2026-11-01"]),
        item("never", "Монстера", "Без полива", []),
        item("middle", "Папоротник", "Средний", ["2026-11-15"]),
      ],
      "",
    );

    assert.deepEqual(
      result.map(value => value.plant.id),
      ["never", "old", "middle", "fresh"],
    );
  },
);

test(
  "watering priority uses the newest valid date even if imported history is unordered",
  () => {
    const result = filterAndSortPlants(
      [
        item("a", "Фикус", "A", ["2026-11-29", "2026-11-03"]),
        item("b", "Монстера", "B", ["2026-11-10"]),
      ],
      "",
    );

    assert.deepEqual(
      result.map(value => value.plant.id),
      ["a", "b"],
    );
  },
);

test(
  "invalid watering dates are ignored and empty valid history is treated as never watered",
  () => {
    assert.equal(getLastWateredAt(["invalid-date"]), null);

    const result = filterAndSortPlants(
      [
        item("dated", "Фикус", "Есть дата", ["2026-11-01"]),
        item("invalid", "Азалия", "Некорректная дата", ["not-a-date"]),
      ],
      "",
    );

    assert.deepEqual(
      result.map(value => value.plant.id),
      ["invalid", "dated"],
    );
  },
);

test(
  "plants watered on the same date use Russian name as a stable tie-breaker",
  () => {
    const result = filterAndSortPlants(
      [
        item("z", "Фикус", "Z", ["2026-11-10"]),
        item("a", "Азалия", "A", ["2026-11-10"]),
      ],
      "",
    );

    assert.deepEqual(
      result.map(value => value.plant.id),
      ["a", "z"],
    );
  },
);
