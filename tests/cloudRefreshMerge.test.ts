import assert from "node:assert/strict";
import test from "node:test";
import { mergeCloudSnapshotWithLocalRecords } from "../src/features/garden/sync/syncRepository.ts";
import type { UserPlant } from "../src/features/garden/types.ts";

function plant(id: string, updatedAt: string, overrides: Partial<UserPlant> = {}): UserPlant {
  return {
    id,
    catalogId: null,
    nickname: id,
    photoId: null,
    photoIds: [],
    deletedPhotoIds: [],
    wateringInterval: 7,
    wateringHistory: [],
    mistingEnabled: true,
    mistingHistory: [],
    fertilizingInterval: 30,
    fertilizingHistory: [],
    supplementalLight: null,
    addedAt: "2026-12-01",
    location: "home",
    notes: [],
    reminders: [],
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt,
    deletedAt: null,
    ...overrides,
  };
}

test("cloud refresh preserves local edits made after the cloud snapshot was requested", () => {
  const remote = plant("shared", "2026-12-02T10:00:00.000Z", { nickname: "Телефон" });
  const local = plant("shared", "2026-12-02T11:00:00.000Z", { nickname: "Новое локальное изменение" });

  const result = mergeCloudSnapshotWithLocalRecords([remote], [local]);

  assert.equal(result.length, 1);
  assert.equal(result[0].nickname, "Новое локальное изменение");
  assert.equal(result[0].updatedAt, local.updatedAt);
});

test("cloud refresh applies newer phone snapshot to a stale desktop record", () => {
  const remote = plant("shared", "2026-12-02T12:00:00.000Z", { nickname: "Актуально с телефона" });
  const local = plant("shared", "2026-12-02T09:00:00.000Z", { nickname: "Старое состояние ПК" });

  const result = mergeCloudSnapshotWithLocalRecords([remote], [local]);

  assert.equal(result[0].nickname, "Актуально с телефона");
});

test("cloud refresh retains local-only records rather than deleting them during snapshot replacement", () => {
  const remote = plant("from-phone", "2026-12-02T12:00:00.000Z");
  const localOnly = plant("local-only", "2026-12-02T11:00:00.000Z");

  const result = mergeCloudSnapshotWithLocalRecords([remote], [localOnly]);

  assert.deepEqual(result.map(item => item.id).sort(), ["from-phone", "local-only"]);
});
