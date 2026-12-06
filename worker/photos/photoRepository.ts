import type {
  CloudPhotoRow,
  PhotoEnv,
  PhotoMetadataRow,
  PlantOwnershipRow,
} from "./photoTypes";

/**
 * Максимальный размер облачной
 * подготовленной фотографии.
 *
 * 400 KiB.
 *
 * Исходные фотографии могут быть
 * большими — этот лимит относится
 * уже к уменьшенному WebP/JPEG.
 */
export const MAX_CLOUD_PHOTO_BYTES =
  400 * 1024;

export function plantReferencesPhoto(
  plant: Pick<PlantOwnershipRow, "photo_id" | "photo_ids">,
  photoId: string,
): boolean {
  try {
    const ids: unknown = JSON.parse(plant.photo_ids);
    return (
      Array.isArray(ids) &&
      ids.includes(photoId)
    ) || plant.photo_id === photoId;
  } catch {
    // Older records may only have the legacy primary photo field.
    return plant.photo_id === photoId;
  }
}

export async function getOwnedPlant(
  env: PhotoEnv,
  userId: string,
  plantId: string,
): Promise<
  PlantOwnershipRow | null
> {
  return env.DB
    .prepare(
      `
        UPDATE plant_photos
        SET
          deleted_at = COALESCE(deleted_at, CURRENT_TIMESTAMP),
          updated_at = CURRENT_TIMESTAMP
        WHERE
          id = ?1
          AND user_id = ?2
          AND deleted_at IS NULL
      `,
    )
    .bind(
      photoId,
      userId,
    )
    .run();
}
