type SyncLogLevel = "info" | "warn" | "error";

export type SyncLogDetails = Record<string, string | number | boolean | null | undefined>;

/**
 * Structured, privacy-safe diagnostics for cross-device sync.
 * Never pass plant names, email addresses, auth headers, photo blobs or tokens.
 */
export function logGardenSync(
  event: string,
  details: SyncLogDetails = {},
  level: SyncLogLevel = "info",
): void {
  if (typeof console === "undefined") return;

  const payload = {
    timestamp: new Date().toISOString(),
    event,
    ...details,
  };
  const prefix = "[PlantCare Sync]";

  if (level === "error") {
    console.error(prefix, payload);
  } else if (level === "warn") {
    console.warn(prefix, payload);
  } else {
    console.info(prefix, payload);
  }
}
