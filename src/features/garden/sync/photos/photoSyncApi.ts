import { logGardenSync } from "../syncLogger";
import type {
  PlantPhoto,
} from "../../types";

/**
 * Same-origin API.
 *
 * Development:
 * /api -> Vite -> localhost:8787
 *
 * Production:
 * /api -> Vercel -> Cloudflare Worker
 */
const API_BASE_URL =
  "/api";

export type PhotoMembershipDiagnosticStatus =
  | "missing_plant"
  | "deleted_plant"
  | "deleted_photo_reference"
  | "missing_plant_reference"
  | "missing_photo_row"
  | "wrong_plant"
  | "deleted_photo_row"
  | "missing_photo_blob"
  | "duplicate_reference";

export interface PhotoMembershipDiagnostic {
  plantId: string;
  photoId: string;
  status: PhotoMembershipDiagnosticStatus;
}

export async function getPhotoMembershipDiagnostics(
  references: Array<{ plantId: string; photoId: string }>,
): Promise<PhotoMembershipDiagnostic[]> {
  const params = new URLSearchParams();
  for (const reference of references.slice(0, 50)) {
    params.append("ref", `${reference.plantId}:${reference.photoId}`);
  }

  const startedAt = Date.now();
  logGardenSync("photo.diagnostics.request-started", { referenceCount: Math.min(references.length, 50) });
  let response: Response;
  try {
    response = await fetch(
      `${API_BASE_URL}/sync/photo-diagnostics?${params.toString()}`,
      {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      },
    );
  } catch (error) {
    logGardenSync("photo.diagnostics.network-failed", {
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : "network error",
    }, "error");
    throw error;
  }

  if (!response.ok) {
    const message = await readError(response);
    logGardenSync("photo.diagnostics.request-failed", {
      httpStatus: response.status,
      durationMs: Date.now() - startedAt,
      error: message,
    }, "error");
    throw new Error(message);
  }

  const data: unknown = await response.json();
  if (
    typeof data !== "object" ||
    data === null ||
    !("requestedIssues" in data) ||
    !Array.isArray(data.requestedIssues)
  ) {
    throw new Error("Сервер вернул некорректный результат диагностики фотографий.");
  }

  const issues = data.requestedIssues.filter((item): item is PhotoMembershipDiagnostic =>
    typeof item === "object" &&
    item !== null &&
    "plantId" in item &&
    typeof item.plantId === "string" &&
    "photoId" in item &&
    typeof item.photoId === "string" &&
    "status" in item &&
    typeof item.status === "string"
  );
  const statusCounts = issues.reduce<Record<string, number>>((counts, issue) => {
    counts[issue.status] = (counts[issue.status] ?? 0) + 1;
    return counts;
  }, {});
  logGardenSync("photo.diagnostics.request-completed", {
    httpStatus: response.status,
    durationMs: Date.now() - startedAt,
    diagnosedCount: issues.length,
    statusCounts: JSON.stringify(statusCounts),
  }, issues.length ? "warn" : "info");
  return issues;
}

export class PhotoRateLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PhotoRateLimitError";
  }
}

export interface RemotePhoto {
  blob: Blob;

  mimeType: string;

  width: number;

  height: number;

  updatedAt: string;
}

async function readError(
  response: Response,
): Promise<string> {
  try {
    const data =
      await response.json() as {
        error?: unknown;
      };

    if (
      typeof data.error ===
        "string"
    ) {
      return data.error;
    }
  } catch {
    // Ignore parse failure.
  }

  return `HTTP ${response.status}`;
}

const PHOTO_UPLOAD_MAX_ATTEMPTS = 3;
const PHOTO_UPLOAD_RETRY_DELAYS_MS = [250, 750] as const;

function isRetryablePhotoUploadStatus(status: number): boolean {
  return [408, 425, 500, 502, 503, 504].includes(status);
}

function waitForPhotoUploadRetry(delayMs: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, delayMs));
}

/**
 * PUT is idempotent for a stable photo ID + plant ID + updatedAt.
 * Retry only transient transport/server failures. Ownership/tombstone
 * conflicts (409) and validation errors are permanent and must stop.
 */
export async function uploadPhotoToCloud(
  photo: PlantPhoto,
  updatedAt: string,
): Promise<void> {
  const startedAt = Date.now();
  const url = `${API_BASE_URL}/photos/${encodeURIComponent(photo.id)}`;
  const init: RequestInit = {
    method: "PUT",
    credentials: "include",
    headers: {
      "Content-Type": photo.mimeType,
      "X-Plant-Id": photo.plantId,
      "X-Photo-Width": String(photo.width),
      "X-Photo-Height": String(photo.height),
      "X-Photo-Updated-At": updatedAt,
    },
    body: photo.blob,
  };

  for (let attempt = 1; attempt <= PHOTO_UPLOAD_MAX_ATTEMPTS; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(url, init);
    } catch (error) {
      const message = error instanceof Error ? error.message : "network error";
      if (attempt === PHOTO_UPLOAD_MAX_ATTEMPTS) {
        logGardenSync("photo.upload.network-failed", {
          durationMs: Date.now() - startedAt,
          photoId: photo.id,
          plantId: photo.plantId,
          blobBytes: photo.blob.size,
          attempts: attempt,
          error: message,
        }, "error");
        throw error;
      }

      const delayMs = PHOTO_UPLOAD_RETRY_DELAYS_MS[attempt - 1];
      logGardenSync("photo.upload.retry-scheduled", {
        photoId: photo.id,
        plantId: photo.plantId,
        attempt,
        nextAttempt: attempt + 1,
        maxAttempts: PHOTO_UPLOAD_MAX_ATTEMPTS,
        delayMs,
        reason: "network-error",
      }, "warn");
      await waitForPhotoUploadRetry(delayMs);
      continue;
    }

    if (response.ok) {
      logGardenSync("photo.upload.completed", {
        httpStatus: response.status,
        durationMs: Date.now() - startedAt,
        photoId: photo.id,
        plantId: photo.plantId,
        blobBytes: photo.blob.size,
        attempts: attempt,
      });
      return;
    }

    const message = await readError(response);
    if (response.status === 429) {
      logGardenSync("photo.upload.rate-limited", {
        httpStatus: 429,
        durationMs: Date.now() - startedAt,
        photoId: photo.id,
        plantId: photo.plantId,
      }, "warn");
      throw new PhotoRateLimitError(message);
    }
    if (!isRetryablePhotoUploadStatus(response.status) || attempt === PHOTO_UPLOAD_MAX_ATTEMPTS) {
      logGardenSync("photo.upload.rejected", {
        httpStatus: response.status,
        durationMs: Date.now() - startedAt,
        photoId: photo.id,
        plantId: photo.plantId,
        blobBytes: photo.blob.size,
        attempts: attempt,
        reason: message,
      }, "error");
      throw new Error(message);
    }

    const delayMs = PHOTO_UPLOAD_RETRY_DELAYS_MS[attempt - 1];
    logGardenSync("photo.upload.retry-scheduled", {
      httpStatus: response.status,
      photoId: photo.id,
      plantId: photo.plantId,
      attempt,
      nextAttempt: attempt + 1,
      maxAttempts: PHOTO_UPLOAD_MAX_ATTEMPTS,
      delayMs,
      reason: message,
    }, "warn");
    await waitForPhotoUploadRetry(delayMs);
  }
}

export async function downloadPhotoFromCloud(
  photoId: string,
): Promise<RemotePhoto | null> {
  const startedAt = Date.now();
  let response: Response;
  try {
    response = await fetch(
      `${API_BASE_URL}/photos/${encodeURIComponent(
        photoId,
      )}`,
      {
        method: "GET",

        credentials: "include",
        cache: "no-store",
      },
    );
  } catch (error) {
    logGardenSync("photo.download.network-failed", {
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : "network error",
    }, "error");
    throw error;
  }

  if (response.status === 404) {
    logGardenSync("photo.download.not-found", { httpStatus: 404 }, "warn");
    return null;
  }

  if (!response.ok) {
    const message = await readError(response);
    if (response.status === 429) {
      logGardenSync("photo.download.rate-limited", {
        httpStatus: 429,
        durationMs: Date.now() - startedAt,
      }, "warn");
      throw new PhotoRateLimitError(message);
    }
    logGardenSync("photo.download.rejected", {
      httpStatus: response.status,
      durationMs: Date.now() - startedAt,
      reason: message,
    }, "error");
    throw new Error(message);
  }

  const width =
    Number(
      response.headers.get(
        "X-Photo-Width",
      ),
    );

  const height =
    Number(
      response.headers.get(
        "X-Photo-Height",
      ),
    );

  const updatedAt =
    response.headers.get(
      "X-Photo-Updated-At",
    );

  const mimeType =
    response.headers
      .get("Content-Type")
      ?.split(";")[0]
      ?.trim();

  if (
    !Number.isFinite(
      width,
    ) ||
    width <= 0 ||
    !Number.isFinite(
      height,
    ) ||
    height <= 0 ||
    !updatedAt ||
    !mimeType
  ) {
    throw new Error(
      "Сервер вернул некорректные метаданные фотографии.",
    );
  }

  const blob = await response.blob();
  const declaredLength = Number(response.headers.get("Content-Length"));
  if (!(blob instanceof Blob) || blob.size <= 0) {
    throw new Error("Облако вернуло пустой Blob фотографии; локальная запись не будет перезаписана.");
  }
  if (Number.isFinite(declaredLength) && declaredLength > 0 && declaredLength !== blob.size) {
    throw new Error(`Размер скачанной фотографии не совпадает с Content-Length: ожидалось ${declaredLength}, получено ${blob.size} байт.`);
  }

  logGardenSync("photo.download.completed", {
    httpStatus: response.status,
    durationMs: Date.now() - startedAt,
    blobBytes: blob.size,
  });
  return { blob, mimeType, width, height, updatedAt };
}