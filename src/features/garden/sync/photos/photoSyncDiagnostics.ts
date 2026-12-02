export type PhotoSyncIssueStatus =
  | "missing_photo_row"
  | "deleted_photo_row"
  | "missing_photo_blob"
  | "wrong_plant"
  | "duplicate_reference";

export interface PhotoSyncIssue {
  plantId: string;
  photoId: string;
  status: PhotoSyncIssueStatus;
}

export interface PhotoSyncDiagnostics {
  ok: true;
  checkedAt: string;
  checkedReferences: number;
  confirmedReferences: number;
  issues: PhotoSyncIssue[];
}

export async function getPhotoSyncDiagnostics(): Promise<PhotoSyncDiagnostics> {
  const response = await fetch("/api/sync/photo-diagnostics", {
    method: "GET",
    credentials: "include",
    cache: "no-store",
    headers: { Accept: "application/json" },
  });

  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const body: unknown = await response.json();
      if (typeof body === "object" && body !== null &&
          "error" in body && typeof body.error === "string") {
        message = body.error;
      }
    } catch {
      // Keep the HTTP status as the fallback message.
    }
    throw new Error(message);
  }

  const result: unknown = await response.json();
  if (typeof result !== "object" || result === null ||
      !("ok" in result) || result.ok !== true ||
      !("checkedAt" in result) || typeof result.checkedAt !== "string" ||
      !("checkedReferences" in result) || typeof result.checkedReferences !== "number" ||
      !("confirmedReferences" in result) || typeof result.confirmedReferences !== "number" ||
      !("issues" in result) || !Array.isArray(result.issues)) {
    throw new Error("Сервер вернул некорректный отчёт диагностики.");
  }

  return result as PhotoSyncDiagnostics;
}
