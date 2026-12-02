import type { PhotoEnv } from "./photoTypes";
import { requirePhotoUser } from "./photoAuth";

interface PlantPhotoReferences {
  id: string;
  photo_id: string | null;
  photo_ids: string;
  deleted_photo_ids: string;
  deleted_at: string | null;
}

interface StoredPhotoMetadata {
  id: string;
  plant_id: string;
  deleted_at: string | null;
  byte_size: number;
  blob_size: number | null;
}

export type PhotoReferenceStatus =
  | "missing_photo_row"
  | "deleted_photo_row"
  | "missing_photo_blob"
  | "wrong_plant"
  | "duplicate_reference";

export interface PhotoReferenceIssue {
  plantId: string;
  photoId: string;
  status: PhotoReferenceStatus;
}

export interface PhotoSyncDiagnostics {
  checkedReferences: number;
  confirmedReferences: number;
  issues: PhotoReferenceIssue[];
}

function parseStringArray(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string" && item.length > 0)
      : [];
  } catch {
    return [];
  }
}

/**
 * Compare only metadata belonging to the authenticated account. Blob contents,
 * email addresses and other users' records are deliberately excluded.
 */
export function analyzePhotoSyncState(
  plants: PlantPhotoReferences[],
  photos: StoredPhotoMetadata[],
): PhotoSyncDiagnostics {
  const activePlants = plants.filter(plant => plant.deleted_at === null);
  const referencesByPhotoId = new Map<string, string[]>();

  for (const plant of activePlants) {
    const tombstones = new Set(parseStringArray(plant.deleted_photo_ids));
    const ids = new Set(parseStringArray(plant.photo_ids));
    if (plant.photo_id) ids.add(plant.photo_id);

    for (const photoId of ids) {
      if (tombstones.has(photoId)) continue;
      const plantIds = referencesByPhotoId.get(photoId) ?? [];
      if (!plantIds.includes(plant.id)) plantIds.push(plant.id);
      referencesByPhotoId.set(photoId, plantIds);
    }
  }

  const photoById = new Map(photos.map(photo => [photo.id, photo]));
  const issues: PhotoReferenceIssue[] = [];
  let checkedReferences = 0;
  let confirmedReferences = 0;

  for (const [photoId, plantIds] of referencesByPhotoId) {
    for (const plantId of plantIds) {
      checkedReferences += 1;
      let status: PhotoReferenceStatus | null = null;
      const stored = photoById.get(photoId);

      if (plantIds.length > 1) {
        status = "duplicate_reference";
      } else if (!stored) {
        status = "missing_photo_row";
      } else if (stored.plant_id !== plantId) {
        status = "wrong_plant";
      } else if (stored.deleted_at !== null) {
        status = "deleted_photo_row";
      } else if (stored.blob_size === null || stored.blob_size <= 0 || stored.blob_size !== stored.byte_size) {
        status = "missing_photo_blob";
      }

      if (status) {
        issues.push({ plantId, photoId, status });
      } else {
        confirmedReferences += 1;
      }
    }
  }

  return { checkedReferences, confirmedReferences, issues };
}

export async function handleGetPhotoSyncDiagnostics(
  request: Request,
  env: PhotoEnv,
): Promise<Response> {
  const user = await requirePhotoUser(request, env);
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [plantsResult, photosResult] = await Promise.all([
    env.DB.prepare(`
      SELECT id, photo_id, photo_ids, deleted_photo_ids, deleted_at
      FROM plants
      WHERE user_id = ?1
      ORDER BY id
    `).bind(user.id).all<PlantPhotoReferences>(),
    env.DB.prepare(`
      SELECT id, plant_id, deleted_at, byte_size, length(photo_blob) AS blob_size
      FROM plant_photos
      WHERE user_id = ?1
      ORDER BY id
    `).bind(user.id).all<StoredPhotoMetadata>(),
  ]);

  const diagnostics = analyzePhotoSyncState(
    plantsResult.results,
    photosResult.results,
  );

  return Response.json({
    ok: true,
    checkedAt: new Date().toISOString(),
    ...diagnostics,
  }, {
    headers: {
      "Cache-Control": "private, no-store",
    },
  });
}
