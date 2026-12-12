import type { PhotoEnv } from "./photoTypes";
import { requirePhotoUser } from "./photoAuth";
import { enforceUserRateLimit } from "../auth";
import { inspectD1Schema } from "../schemaHealth";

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
  | "duplicate_reference"
  | "missing_plant"
  | "deleted_plant"
  | "deleted_photo_reference"
  | "missing_plant_reference"
  | "reference_check_limited"
  | "deletion_state_unavailable";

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


export function analyzeRequestedPhotoReferences(
  requestedPairs: Array<{ plantId: string; photoId: string }>,
  plants: PlantPhotoReferences[],
  photos: StoredPhotoMetadata[],
  availability: { photoIdsAvailable: boolean; deletedPhotoIdsAvailable: boolean },
): { requestedConfirmedReferences: number; requestedIssues: PhotoReferenceIssue[] } {
  const plantsById = new Map(plants.map(plant => [plant.id, plant]));
  const photosById = new Map(photos.map(photo => [photo.id, photo]));
  const activePlantIdsByPhotoId = new Map<string, Set<string>>();
  for (const plant of plants) {
    if (plant.deleted_at !== null) continue;
    const tombstones = new Set(parseStringArray(plant.deleted_photo_ids));
    const ids = new Set(parseStringArray(plant.photo_ids));
    if (plant.photo_id) ids.add(plant.photo_id);
    for (const photoId of ids) {
      if (tombstones.has(photoId)) continue;
      const owners = activePlantIdsByPhotoId.get(photoId) ?? new Set<string>();
      owners.add(plant.id);
      activePlantIdsByPhotoId.set(photoId, owners);
    }
  }

  const requestedIssues: PhotoReferenceIssue[] = [];
  let requestedConfirmedReferences = 0;
  for (const pair of requestedPairs) {
    const plant = plantsById.get(pair.plantId);
    const photo = photosById.get(pair.photoId);
    let status: PhotoReferenceStatus | null = null;
    if ((activePlantIdsByPhotoId.get(pair.photoId)?.size ?? 0) > 1) status = "duplicate_reference";
    else if (!plant) status = "missing_plant";
    else if (plant.deleted_at !== null) status = "deleted_plant";
    else if (availability.deletedPhotoIdsAvailable && parseStringArray(plant.deleted_photo_ids).includes(pair.photoId)) status = "deleted_photo_reference";
    else if (!parseStringArray(plant.photo_ids).includes(pair.photoId) && plant.photo_id !== pair.photoId) {
      status = availability.photoIdsAvailable ? "missing_plant_reference" : "reference_check_limited";
    }
    else if (!photo) status = "missing_photo_row";
    else if (photo.plant_id !== pair.plantId) status = "wrong_plant";
    else if (photo.deleted_at !== null) status = "deleted_photo_row";
    else if (photo.blob_size === null || photo.blob_size <= 0 || photo.blob_size !== photo.byte_size) status = "missing_photo_blob";
    else if (!availability.deletedPhotoIdsAvailable) status = "deletion_state_unavailable";
    if (status) requestedIssues.push({ plantId: pair.plantId, photoId: pair.photoId, status });
    else requestedConfirmedReferences += 1;
  }
  return { requestedConfirmedReferences, requestedIssues };
}

function urlSearchParams(url: string): Array<{ plantId: string; photoId: string }> {
  const params = new URL(url).searchParams;
  return params.getAll("ref").slice(0, 50).flatMap(value => {
    const separator = value.indexOf(":");
    if (separator <= 0 || separator === value.length - 1) return [];
    return [{ plantId: value.slice(0, separator), photoId: value.slice(separator + 1) }];
  });
}

export async function handleGetPhotoSyncDiagnostics(
  request: Request,
  env: PhotoEnv,
): Promise<Response> {
  const user = await requirePhotoUser(request, env);
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const rateLimitResponse = await enforceUserRateLimit(env, user.id, 1);
  if (rateLimitResponse) return rateLimitResponse;

  // Diagnostics must remain useful while the schema guard blocks writes.
  // Inspect schema metadata, then select only columns that actually exist.
  const schema = await inspectD1Schema(env.DB);
  const missing = new Set(schema.missingColumns);
  const plantsAvailable = !schema.missingTables.includes("plants") &&
    !missing.has("plants.id") &&
    !missing.has("plants.user_id") &&
    !missing.has("plants.photo_id");
  const photosAvailable = !schema.missingTables.includes("plant_photos") &&
    !missing.has("plant_photos.id") &&
    !missing.has("plant_photos.user_id") &&
    !missing.has("plant_photos.plant_id");

  if (!plantsAvailable) {
    return Response.json({
      ok: true,
      checkedAt: new Date().toISOString(),
      checkedReferences: 0,
      confirmedReferences: 0,
      issues: [],
      cloudDiagnosticsAvailable: false,
      cloudDiagnosticsReason: "Таблица plants отсутствует.",
      schemaReady: false,
      missingTables: schema.missingTables,
      missingColumns: schema.missingColumns,
      missingTriggers: schema.missingTriggers,
      unsafeTriggers: schema.unsafeTriggers,
      appliedMigrations: schema.appliedMigrations,
      pendingMigrations: schema.pendingMigrations,
      migrationLedgerConflicts: schema.migrationLedgerConflicts,
      migrationExecutionBlocked: schema.migrationExecutionBlocked,
    }, { headers: { "Cache-Control": "private, no-store" } });
  }

  const photoIdsExpression = missing.has("plants.photo_ids")
    ? "CASE WHEN photo_id IS NULL THEN '[]' ELSE json_array(photo_id) END"
    : "photo_ids";
  const deletedPhotoIdsExpression = missing.has("plants.deleted_photo_ids")
    ? "'[]'"
    : "deleted_photo_ids";
  const plantDeletedAtExpression = missing.has("plants.deleted_at")
    ? "NULL"
    : "deleted_at";

  const plantsResult = await env.DB.prepare(`
    SELECT id, photo_id, ${photoIdsExpression} AS photo_ids,
      ${deletedPhotoIdsExpression} AS deleted_photo_ids,
      ${plantDeletedAtExpression} AS deleted_at
    FROM plants
    WHERE user_id = ?1
    ORDER BY id
  `).bind(user.id).all<PlantPhotoReferences>();

  let photosResult: { results: StoredPhotoMetadata[] } = { results: [] };
  if (photosAvailable) {
    const photoDeletedAtExpression = missing.has("plant_photos.deleted_at") ? "NULL" : "deleted_at";
    const blobSizeExpression = missing.has("plant_photos.photo_blob")
      ? "NULL"
      : "length(photo_blob)";
    const byteSizeExpression = missing.has("plant_photos.byte_size")
      ? (missing.has("plant_photos.photo_blob") ? "NULL" : "length(photo_blob)")
      : "byte_size";
    photosResult = await env.DB.prepare(`
      SELECT id, plant_id, ${photoDeletedAtExpression} AS deleted_at,
        ${byteSizeExpression} AS byte_size, ${blobSizeExpression} AS blob_size
      FROM plant_photos
      WHERE user_id = ?1
      ORDER BY id
    `).bind(user.id).all<StoredPhotoMetadata>();
  }

  const diagnostics = analyzePhotoSyncState(plantsResult.results, photosResult.results);
  const availablePlantPhotoReferences = new Set<string>();
  for (const plant of plantsResult.results) {
    if (plant.deleted_at !== null) continue;
    const tombstones = new Set(parseStringArray(plant.deleted_photo_ids));
    const ids = new Set(parseStringArray(plant.photo_ids));
    if (plant.photo_id) ids.add(plant.photo_id);
    for (const id of ids) if (!tombstones.has(id)) availablePlantPhotoReferences.add(id);
  }
  const cloudPhotoRows = {
    totalRecords: photosResult.results.length,
    activeRecords: photosResult.results.filter(photo => photo.deleted_at === null).length,
    tombstonedRecords: photosResult.results.filter(photo => photo.deleted_at !== null).length,
    referencedByAvailablePlantFields: photosResult.results.filter(photo => availablePlantPhotoReferences.has(photo.id)).length,
    notReferencedByAvailablePlantFields: photosResult.results.filter(photo => !availablePlantPhotoReferences.has(photo.id)).length,
    referenceCoverageLimited: missing.has("plants.photo_ids"),
    deletionStateLimited: missing.has("plants.deleted_photo_ids"),
  };
  const requestedPairs = urlSearchParams(request.url);
  const requestedDiagnostics = analyzeRequestedPhotoReferences(
    requestedPairs,
    plantsResult.results,
    photosResult.results,
    {
      photoIdsAvailable: !missing.has("plants.photo_ids"),
      deletedPhotoIdsAvailable: !missing.has("plants.deleted_photo_ids"),
    },
  );

  return Response.json({
    ok: true,
    checkedAt: new Date().toISOString(),
    ...diagnostics,
    cloudPhotoRows,
    requestedCheckedReferences: requestedPairs.length,
    requestedIssues: requestedDiagnostics.requestedIssues,
    requestedConfirmedReferences: requestedDiagnostics.requestedConfirmedReferences,
    cloudDiagnosticsAvailable: photosAvailable,
    schemaReady: schema.ready,
    missingTables: schema.missingTables,
    missingColumns: schema.missingColumns,
    missingTriggers: schema.missingTriggers,
    unsafeTriggers: schema.unsafeTriggers,
    migrationLedgerAvailable: schema.migrationLedgerAvailable,
    appliedMigrations: schema.appliedMigrations,
    pendingMigrations: schema.pendingMigrations,
    likelyMigrations: schema.likelyMigrations,
    migrationLedgerConflicts: schema.migrationLedgerConflicts,
    migrationExecutionBlocked: schema.migrationExecutionBlocked,
  }, { headers: { "Cache-Control": "private, no-store" } });
}
