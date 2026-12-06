import assert from "node:assert/strict";
import test from "node:test";
import { findMissingOrInvalidPlantPhotoIds } from "../src/features/garden/model/photoSyncIntegrity.ts";
import type { UserPlant } from "../src/features/garden/types.ts";

const plant = (photoIds: string[]): UserPlant => ({
  id: "plant-1",
  deletedAt: null,
  photoId: null,
  photoIds,
} as UserPlant);

test("requires a non-empty Blob with the matching plant owner for every active photo reference", () => {
  const plants = [plant(["missing", "empty", "wrong-owner", "valid"])];
  const photos = [
    { id: "empty", plantId: "plant-1", blob: new Blob([]) },
    { id: "wrong-owner", plantId: "plant-2", blob: new Blob(["image"]) },
    { id: "valid", plantId: "plant-1", blob: new Blob(["image"]) },
  ];
  assert.deepEqual(findMissingOrInvalidPlantPhotoIds(plants, photos), [
    "missing",
    "empty",
    "wrong-owner",
  ]);
});

test("ignores tombstoned and soft-deleted plant references", () => {
  const deleted = { ...plant(["old-photo"]), deletedAt: "2026-01-01T00:00:00.000Z" } as UserPlant;
  assert.deepEqual(findMissingOrInvalidPlantPhotoIds([deleted], []), []);
});
