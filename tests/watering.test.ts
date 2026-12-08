import assert from "node:assert/strict";
import test from "node:test";
import { daysSince, getLastWateredDate, getWateringAnalytics, getWateringHistoryNewestFirst, getWateringStatus, normalizeWateringInterval, replaceLastWateringDate } from "../src/features/garden/model/watering.ts";
import type { UserPlant } from "../src/features/garden/types.ts";

const NOW = Date.parse("2026-08-10T00:00:00.000Z");
const plant: UserPlant = {
  id: "plant-1", catalogId: "monstera", nickname: "Монстера", photo: null,
  wateringInterval: 7, wateringHistory: [], mistingHistory: [],
  fertilizingInterval: 30, fertilizingHistory: [], addedAt: "2026-08-01",
  location: "home", notes: [], reminders: [],
};


test("normalizes invalid watering intervals so indicators never have zero drops", () => {
  assert.equal(normalizeWateringInterval(0), 7);
  assert.equal(normalizeWateringInterval(-3), 7);
  assert.equal(normalizeWateringInterval(Number.NaN), 7);
  assert.equal(normalizeWateringInterval(0.4), 1);
  assert.equal(normalizeWateringInterval(12), 12);

  const legacyPlant = { ...plant, wateringInterval: 0, wateringHistory: ["2026-08-07"] };
  assert.equal(getWateringStatus(legacyPlant, NOW).daysUntil, 4);
});

test("calculates whole days from an explicit clock", () => {
  assert.equal(daysSince("2026-08-07T00:00:00.000Z", NOW), 3);
});

test("marks a plant without history as needing its first watering", () => {
  assert.deepEqual(getWateringStatus(plant, NOW), {
    label: "Полейте сегодня", color: "gray", daysUntil: 0, urgency: 0.5,
  });
});

test("returns green, tomorrow, due, and overdue statuses", () => {
  const withLastWatering = (date: string) => ({ ...plant, wateringHistory: [date] });
  assert.equal(getWateringStatus(withLastWatering("2026-08-07"), NOW).color, "green");
  assert.deepEqual(getWateringStatus(withLastWatering("2026-08-04"), NOW), {
    label: "Полейте завтра", color: "yellow", daysUntil: 1, urgency: 0.7,
  });
  assert.deepEqual(getWateringStatus(withLastWatering("2026-08-03"), NOW), {
    label: "Полейте сегодня", color: "red", daysUntil: 0, urgency: 1,
  });
  assert.deepEqual(getWateringStatus(withLastWatering("2026-08-01"), NOW), {
    label: "Просрочено 2 дн.", color: "red", daysUntil: -2, urgency: 1,
  });
});

test("edits only the latest watering record", () => {
  assert.deepEqual(
    replaceLastWateringDate(["2026-07-01", "2026-08-01"], "2026-08-03"),
    ["2026-07-01", "2026-08-03"],
  );
  assert.deepEqual(replaceLastWateringDate([], "2026-08-03"), ["2026-08-03"]);
});

test("removes only the latest watering record", () => {
  assert.deepEqual(
    replaceLastWateringDate(["2026-07-01", "2026-08-01"], null),
    ["2026-07-01"],
  );
});

test("uses the newest valid watering date even when imported history is unordered", () => {
  assert.equal(
    getLastWateredDate(["2026-08-07", "invalid", "2026-08-09", "2026-08-01"]),
    "2026-08-09",
  );
  const unordered = { ...plant, wateringHistory: ["2026-08-07", "2026-08-09"] };
  assert.equal(getWateringStatus(unordered, NOW).daysUntil, 6);
});

test("calculates actual intervals and only suggests changes with enough data", () => {
  const oneInterval = getWateringAnalytics(
    ["2026-08-01", "2026-08-08"],
    14,
  );
  assert.equal(oneInterval.averageInterval, 7);
  assert.equal(oneInterval.suggestedInterval, null);
  assert.equal(oneInterval.suggestionReason, null);

  const enoughHistory = getWateringAnalytics(
    ["2026-08-01", "2026-08-08", "2026-08-22"],
    14,
  );
  assert.deepEqual(enoughHistory.intervals, [7, 14]);
  assert.equal(enoughHistory.averageInterval, 10.5);
  assert.equal(enoughHistory.suggestedInterval, 11);
  assert.ok(enoughHistory.suggestionReason?.includes("около 11 дн."));
});

test("ignores invalid and duplicate watering dates in analytics", () => {
  const analytics = getWateringAnalytics(
    ["2026-08-01", "2026-08-01", "bad-date", "2026-08-08", "2026-08-15"],
    7,
  );
  assert.equal(analytics.validWateringCount, 3);
  assert.deepEqual(analytics.intervals, [7, 7]);
  assert.equal(analytics.suggestedInterval, 7);
});

test("detects a recent change in watering frequency only with enough intervals", () => {
  const analytics = getWateringAnalytics(
    ["2026-08-01", "2026-08-08", "2026-08-15", "2026-08-29", "2026-09-12"],
    7,
  );
  assert.equal(analytics.trend, "less-frequent");
});

test("displays valid watering history newest-first regardless of imported order", () => {
  assert.deepEqual(
    getWateringHistoryNewestFirst([
      "2026-08-01",
      "bad-date",
      "2026-08-09",
      "2026-08-05",
    ]),
    ["2026-08-09", "2026-08-05", "2026-08-01"],
  );
});
