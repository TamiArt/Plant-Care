import type { PlantPhoto, UserPlant } from "../types";
import { getPlantPhotoIds } from "./photos";

export function getReferencedPlantPhotoIds(
  plants: UserPlant[],
): string[] {
  return [
    ...new Set(
      plants.flatMap(plant =>
        plant.deletedAt === null
          ? getPlantPhotoIds(plant)
          : [],
      ),
    ),
  ];
}

export function findMissingPlantPhotoIds(
  plants: UserPlant[],
  availablePhotoIds: Iterable<string>,
): string[] {
  const available = new Set(availablePhotoIds);

  return getReferencedPlantPhotoIds(plants).filter(
    photoId => !available.has(photoId),
  );
}


/**
 * Finds photo IDs that the server did not acknowledge as belonging to the
 * same plant after a metadata sync. Uploading these IDs would predictably
 * produce HTTP 409 from PUT /api/photos/:id.
 */
export function findUnconfirmedPhotoReferences(
  localPlants: UserPlant[],
  remotePlants: UserPlant[],
): Array<{ plantId: string; photoId: string }> {
  const remoteById = new Map(
    remotePlants.map(plant => [plant.id, plant]),
  );

  const conflicts: Array<{ plantId: string; photoId: string }> = [];

  for (const plant of localPlants) {
    if (plant.deletedAt !== null) continue;

    const remote = remoteById.get(plant.id);
    const remotePhotoIds = new Set(
      remote ? getPlantPhotoIds(remote) : [],
    );

    for (const photoId of getPlantPhotoIds(plant)) {
      if (!remotePhotoIds.has(photoId)) {
        conflicts.push({ plantId: plant.id, photoId });
      }
    }
  }

  return conflicts;
}


/**
 * A photo UUID must be referenced by at most one active plant. Detect
 * duplicate references before writing metadata or uploading blobs.
 */
export function findDuplicatePhotoReferences(
  plants: UserPlant[],
): Array<{ photoId: string; plantIds: string[] }> {
  const plantIdsByPhotoId = new Map<string, Set<string>>();

  for (const plant of plants) {
    if (plant.deletedAt !== null) continue;

    for (const photoId of getPlantPhotoIds(plant)) {
      const plantIds = plantIdsByPhotoId.get(photoId) ?? new Set<string>();
      plantIds.add(plant.id);
      plantIdsByPhotoId.set(photoId, plantIds);
    }
  }

  return [...plantIdsByPhotoId.entries()]
    .filter(([, plantIds]) => plantIds.size > 1)
    .map(([photoId, plantIds]) => ({
      photoId,
      plantIds: [...plantIds],
    }));
}


/**
 * A gallery reference is satisfied only by a non-empty Blob stored under the
 * same photo ID and owning plant. A metadata-only IndexedDB row is not a photo.
 */
export function findMissingOrInvalidPlantPhotoIds(
  plants: UserPlant[],
  localPhotos: Array<Pick<PlantPhoto, "id" | "plantId" | "blob">>,
): string[] {
  const ownersByPhotoId = new Map<string, Set<string>>();
  for (const plant of plants) {
    if (plant.deletedAt !== null) continue;
    for (const photoId of getPlantPhotoIds(plant)) {
      const owners = ownersByPhotoId.get(photoId) ?? new Set<string>();
      owners.add(plant.id);
      ownersByPhotoId.set(photoId, owners);
    }
  }
  const photosById = new Map(localPhotos.map(photo => [photo.id, photo]));
  return [...ownersByPhotoId.keys()].filter(photoId => {
    const owners = ownersByPhotoId.get(photoId);
    const photo = photosById.get(photoId);
    return !owners || owners.size !== 1 || !photo ||
      photo.plantId !== [...owners][0] ||
      !(photo.blob instanceof Blob) ||
      photo.blob.size <= 0;
  });
}
