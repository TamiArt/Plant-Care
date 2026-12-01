import type { PlantLocation, UserPlant } from "../types";
import type { PreparedPhoto } from "../services/preparePhoto";

export interface GardenOperationResult {
  ok: boolean;
  error?: string;
}

export type GardenSyncStatus =
  | "idle"
  | "syncing"
  | "synced"
  | "offline"
  | "error";

export interface GardenSyncResult extends GardenOperationResult {
  syncedAt?: string;
}

export interface AddPlantInput {
  catalogId: string | null;
  nickname: string;
  wateringInterval: number;
  location?: PlantLocation;
  photo?: PreparedPhoto | null;
  extra?: Partial<UserPlant>;
}

export interface UpdatePlantPhotoOptions {
  photo?: PreparedPhoto | null;
  removePhoto?: boolean;
  gallery?: Array<{ photoId?: string; photo?: PreparedPhoto }>;
  primaryPhotoIndex?: number | null;
}
