import { useCallback } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { UserPlant } from "../types";
import {
  savePlant,
  savePlantPhotoGallery,
  softDeletePlant,
  type SavePlantPhotoInput,
} from "../repository/gardenRepository";
import { getPlantPhotoIds } from "../model/photos";
import { buildPhotoGallery, mergePhotoDeletionTombstones } from "../model/photoGallery";
import type {
  AddPlantInput,
  GardenOperationResult,
  UpdatePlantPhotoOptions,
} from "./gardenTypes";

type Execute = (operation: () => Promise<void>) => Promise<GardenOperationResult>;

interface UseGardenPlantActionsOptions {
  plants: UserPlant[];
  setPlants: Dispatch<SetStateAction<UserPlant[]>>;
  execute: Execute;
  createId: () => string;
  nowIso: () => string;
  todayStr: () => string;
}

export function useGardenPlantActions({
  plants,
  setPlants,
  execute,
  createId,
  nowIso,
  todayStr,
}: UseGardenPlantActionsOptions) {
  const addPlant = useCallback(
    async ({
      catalogId,
      nickname,
      wateringInterval,
      location = "home",
      photo = null,
      extra = {},
    }: AddPlantInput): Promise<GardenOperationResult> => {
      const plantId = createId();
      const photoId = photo ? createId() : null;
      const timestamp = nowIso();

      const plant: UserPlant = {
        ...extra,
        id: plantId,
        catalogId,
        nickname,
        photoId,
        photoIds: photoId ? [photoId] : [],
        wateringInterval,
        location,
        wateringHistory: extra.wateringHistory ?? [],
        mistingHistory: extra.mistingHistory ?? [],
        fertilizingInterval: extra.fertilizingInterval ?? 30,
        fertilizingHistory: extra.fertilizingHistory ?? [],
        notes: extra.notes ?? [],
        reminders: extra.reminders ?? [],
        addedAt: extra.addedAt ?? todayStr(),
        createdAt: timestamp,
        updatedAt: timestamp,
        deletedAt: null,
      };

      return execute(async () => {
        const photoRecord: SavePlantPhotoInput | null =
          photo && photoId
            ? {
                id: photoId,
                plantId,
                blob: photo.blob,
                mimeType: photo.mimeType,
                width: photo.width,
                height: photo.height,
              }
            : null;

        await savePlant(plant, photoRecord);
        setPlants(current => [...current, plant]);
      });
    },
    [execute, setPlants, createId, nowIso, todayStr],
  );

  const updatePlant = useCallback(
    async (
      id: string,
      changes: Partial<UserPlant>,
      photoOptions: UpdatePlantPhotoOptions = {},
    ): Promise<GardenOperationResult> => {
      const currentPlant = plants.find(plant => plant.id === id);
      if (!currentPlant) {
        return { ok: false, error: "Растение не найдено." };
      }

      const { photo = null, removePhoto = false, gallery } = photoOptions;

      if (gallery) {
        const galleryResult = buildPhotoGallery(
          getPlantPhotoIds(currentPlant),
          currentPlant.photoId,
          gallery,
          photoOptions.primaryPhotoIndex ?? null,
          createId,
        );

        const requestedPrimary =
          typeof changes.photoId === "string" &&
          galleryResult.photoIds.includes(changes.photoId)
            ? changes.photoId
            : null;

        const nextPlant: UserPlant = {
          ...currentPlant,
          ...changes,
          photoIds: galleryResult.photoIds,
          photoId: requestedPrimary ?? galleryResult.primaryPhotoId,
          deletedPhotoIds: mergePhotoDeletionTombstones(
            currentPlant.deletedPhotoIds ?? [],
            galleryResult.removedPhotoIds,
            galleryResult.photoIds,
          ),
          updatedAt: nowIso(),
          deletedAt: null,
        };

        return execute(async () => {
          await savePlantPhotoGallery(
            nextPlant,
            galleryResult.newPhotos.map(item => ({
              id: item.id,
              plantId: currentPlant.id,
              ...item.photo,
            })),
            galleryResult.removedPhotoIds,
          );

          setPlants(current =>
            current.map(item => item.id === id ? nextPlant : item),
          );
        });
      }

      const nextPhotoId = photo
        ? createId()
        : removePhoto
          ? null
          : currentPlant.photoId;

      const currentPhotoIds = getPlantPhotoIds(currentPlant);
      const nextPhotoIds = photo
        ? [
            ...currentPhotoIds.filter(photoId => photoId !== currentPlant.photoId),
            nextPhotoId!,
          ]
        : removePhoto
          ? currentPhotoIds.filter(photoId => photoId !== currentPlant.photoId)
          : currentPhotoIds;

      const nextPlant: UserPlant = {
        ...currentPlant,
        ...changes,
        id: currentPlant.id,
        photoId: nextPhotoId,
        photoIds: nextPhotoIds,
        deletedPhotoIds: [
          ...new Set([
            ...(currentPlant.deletedPhotoIds ?? []),
            ...(photo || removePhoto ? [currentPlant.photoId] : []),
          ]),
        ].filter(
          (photoId): photoId is string =>
            typeof photoId === "string" && !nextPhotoIds.includes(photoId),
        ),
        createdAt: currentPlant.createdAt,
        updatedAt: nowIso(),
        deletedAt: null,
      };

      return execute(async () => {
        const photoRecord: SavePlantPhotoInput | null =
          photo && nextPhotoId
            ? {
                id: nextPhotoId,
                plantId: id,
                blob: photo.blob,
                mimeType: photo.mimeType,
                width: photo.width,
                height: photo.height,
              }
            : null;

        await savePlant(
          nextPlant,
          photoRecord,
          photo || removePhoto ? currentPlant.photoId : null,
        );

        setPlants(current =>
          current.map(plant => plant.id === id ? nextPlant : plant),
        );
      });
    },
    [execute, plants, setPlants, createId, nowIso],
  );

  const removePlant = useCallback(
    async (id: string): Promise<GardenOperationResult> => {
      const plant = plants.find(item => item.id === id);
      if (!plant) {
        return { ok: false, error: "Растение не найдено." };
      }

      const timestamp = nowIso();
      const tombstone: UserPlant = {
        ...plant,
        updatedAt: timestamp,
        deletedAt: timestamp,
      };

      return execute(async () => {
        await softDeletePlant(tombstone);
        setPlants(current => current.filter(item => item.id !== id));
      });
    },
    [execute, plants, setPlants, nowIso],
  );

  const mutatePlant = useCallback(
    async (
      id: string,
      mutate: (plant: UserPlant) => UserPlant,
    ): Promise<GardenOperationResult> => {
      const currentPlant = plants.find(plant => plant.id === id);
      if (!currentPlant) {
        return { ok: false, error: "Растение не найдено." };
      }

      const mutated = mutate(currentPlant);
      if (mutated === currentPlant) {
        return { ok: true };
      }

      const nextPlant: UserPlant = {
        ...mutated,
        id: currentPlant.id,
        createdAt: currentPlant.createdAt,
        updatedAt: nowIso(),
        deletedAt: null,
      };

      return execute(async () => {
        await savePlant(nextPlant);
        setPlants(current =>
          current.map(plant => plant.id === id ? nextPlant : plant),
        );
      });
    },
    [execute, plants, setPlants, nowIso],
  );

  return {
    addPlant,
    updatePlant,
    removePlant,
    mutatePlant,
  };
}
