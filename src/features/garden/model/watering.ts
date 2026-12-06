import type { UserPlant } from "../types";

const DAY_MS = 86_400_000;
const DEFAULT_WATERING_INTERVAL_DAYS = 7;

/** Keeps legacy or damaged interval values from producing an empty watering indicator. */
export function normalizeWateringInterval(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.max(1, Math.round(value))
    : DEFAULT_WATERING_INTERVAL_DAYS;
}

export interface WateringStatus {
  label: string;
  color: "green" | "yellow" | "red" | "gray";
  daysUntil: number;
  urgency: number;
}

export interface WateringAnalytics {
  validWateringCount: number;
  intervalCount: number;
  intervals: number[];
  averageInterval: number | null;
  medianInterval: number | null;
  recentAverageInterval: number | null;
  trend: "more-frequent" | "less-frequent" | "stable" | "insufficient-data";
  suggestedInterval: number | null;
  suggestionReason: string | null;
}

function parseDate(value: string): number | null {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

export function daysSince(dateStr: string, now: number = Date.now()): number {
  const timestamp = parseDate(dateStr);
  if (timestamp === null) return 0;
  return Math.floor((now - timestamp) / DAY_MS);
}

/** Most recent valid date; imported histories are not guaranteed to be ordered. */
export function getLastWateredDate(history: string[]): string | null {
  let latest: { value: string; timestamp: number } | null = null;
  for (const value of history) {
    const timestamp = parseDate(value);
    if (timestamp !== null && (!latest || timestamp > latest.timestamp)) {
      latest = { value, timestamp };
    }
  }
  return latest?.value ?? null;
}

/** Valid watering records ordered newest-first for history display. */
export function getWateringHistoryNewestFirst(history: string[]): string[] {
  return history
    .map(value => ({ value, timestamp: parseDate(value) }))
    .filter((item): item is { value: string; timestamp: number } =>
      item.timestamp !== null,
    )
    .sort((first, second) => second.timestamp - first.timestamp)
    .map(item => item.value);
}

export function getWateringStatus(plant: UserPlant, now: number = Date.now()): WateringStatus {
  const lastWatering = getLastWateredDate(plant.wateringHistory);
  if (!lastWatering) {
    return { label: "Полейте сегодня", color: "gray", daysUntil: 0, urgency: 0.5 };
  }

  const daysUntil = normalizeWateringInterval(plant.wateringInterval) - daysSince(lastWatering, now);
  if (daysUntil <= 0) {
    return {
      label: daysUntil === 0 ? "Полейте сегодня" : `Просрочено ${Math.abs(daysUntil)} дн.`,
      color: "red",
      daysUntil,
      urgency: 1,
    };
  }
  if (daysUntil === 1) {
    return { label: "Полейте завтра", color: "yellow", daysUntil, urgency: 0.7 };
  }
  return { label: `Через ${daysUntil} дн.`, color: "green", daysUntil, urgency: 0 };
}

/**
 * Summarizes actual watering intervals. Suggestions are informational only:
 * this function never changes the configured interval or watering history.
 */
export function getWateringAnalytics(
  history: string[],
  configuredInterval: number,
): WateringAnalytics {
  const timestamps = [...new Set(
    history
      .map(parseDate)
      .filter((value): value is number => value !== null),
  )].sort((a, b) => a - b);

  const intervals = timestamps.slice(1).map((timestamp, index) =>
    Math.max(1, Math.round((timestamp - timestamps[index]) / DAY_MS)),
  );

  const averageInterval = intervals.length
    ? intervals.reduce((sum, value) => sum + value, 0) / intervals.length
    : null;
  const medianInterval = median(intervals);
  const recentIntervals = intervals.slice(-3);
  const recentAverageInterval = recentIntervals.length
    ? recentIntervals.reduce((sum, value) => sum + value, 0) / recentIntervals.length
    : null;

  let trend: WateringAnalytics["trend"] = "insufficient-data";
  if (intervals.length >= 4 && recentAverageInterval !== null) {
    const previous = intervals.slice(0, -recentIntervals.length);
    const previousAverage = previous.reduce((sum, value) => sum + value, 0) / previous.length;
    const difference = recentAverageInterval - previousAverage;
    trend = difference <= -1.5
      ? "more-frequent"
      : difference >= 1.5
        ? "less-frequent"
        : "stable";
  }

  const suggestedInterval = intervals.length < 2 || medianInterval === null
    ? null
    : Math.max(1, Math.round(medianInterval));
  const suggestionReason = suggestedInterval !== null &&
    Math.abs(suggestedInterval - configuredInterval) >= 2
    ? `Фактический типичный интервал — около ${suggestedInterval} дн. Текущая настройка — ${configuredInterval} дн. Проверьте условия и при желании скорректируйте график.`
    : null;

  return {
    validWateringCount: timestamps.length,
    intervalCount: intervals.length,
    intervals,
    averageInterval,
    medianInterval,
    recentAverageInterval,
    trend,
    suggestedInterval,
    suggestionReason,
  };
}

export function replaceLastWateringDate(history: string[], date: string | null): string[] {
  const previous = history.slice(0, -1);
  return date ? [...previous, date] : previous;
}
