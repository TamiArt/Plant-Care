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
  wateringInterval = 7,
) {
  const plant = {
    id,
    nickname,
    wateringHistory,
    wateringInterval,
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
  "watering priority sorts by days until the next watering, most overdue first",
  () => {
    const now = Date.parse("2026-12-02T00:00:00.000Z");
    const result = filterAndSortPlants(
      [
        item("long-interval", "Фикус", "Давно поливали, но срок не скоро", ["2026-11-20"], 30),
        item("overdue-less", "Папоротник", "Небольшая просрочка", ["2026-11-28"], 3),
        item("overdue-most", "Азалия", "Большая просрочка", ["2026-11-15"], 7),
        item("never", "Монстера", "Ещё не поливали", []),
        item("due-today", "Орхидея", "Полить сегодня", ["2026-11-25"], 7),
        item("tomorrow", "Спатифиллум", "Полить завтра", ["2026-11-26"], 7),
      ],
      "",
      now,
    );

    assert.deepEqual(
      result.map(value => value.plant.id),
      ["overdue-most", "overdue-less", "never", "due-today", "tomorrow", "long-interval"],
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
      ["b", "a"],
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
      ["dated", "invalid"],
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

test("sorts a large collection without mutating the source array", () => {
  const items = Array.from({ length: 1_000 }, (_, index) => {
    const date = new Date(Date.UTC(2026, 0, 1 + index))
      .toISOString()
      .slice(0, 10);
    return item(`plant-${index}`, `Растение ${index}`, `P${index}`, [date]);
  });
  items.push(item("never-watered", "Без полива", "Никогда", []));
  const original = [...items];

  const sorted = filterAndSortPlants(items, "", Date.parse("2030-01-01T00:00:00.000Z"));

  assert.equal(sorted.length, 1_001);
  assert.equal(sorted[0].plant.id, "plant-0");
  assert.equal(sorted.at(-1)?.plant.id, "never-watered");
  assert.deepEqual(items, original);
});
