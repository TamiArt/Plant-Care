import assert from "node:assert/strict";
import test from "node:test";

import { resolveSyncedPlantRecords } from "../src/features/garden/repository/gardenRepository.ts";
import type { UserPlant } from "../src/features/garden/types.ts";

function plant(overrides: Partial<UserPlant> = {}): UserPlant {
  return {
    id: "plant-1",
    catalogId: null,
    nickname: "Монстера",
    photoId: null,
    photoIds: [],
    deletedPhotoIds: [],
    wateringInterval: 7,
    wateringHistory: ["2026-12-01"],
    mistingEnabled: true,
    mistingHistory: [],
    fertilizingInterval: 30,
    fertilizingHistory: [],
    supplementalLight: null,
    addedAt: "2026-10-01",
    location: "home",
    notes: [],
    reminders: [],
    createdAt: "2026-10-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    deletedAt: null,
    ...overrides,
  };
}

test("sync resolution keeps edits made locally while the cloud request is in flight", () => {
  const requestSnapshot = plant({
    nickname: "До изменения",
    notes: [],
    wateringHistory: ["2026-12-01"],
  });
  const latestLocal = plant({
    nickname: "Изменено во время sync",
    notes: [{ id: "note-local", createdAt: "2026-12-02", content: "Новая заметка" }],
    wateringHistory: ["2026-12-01", "2026-12-02"],
    updatedAt: "2026-12-02T10:02:00.000Z",
  });
  const serverResponse = plant({
    nickname: "До изменения",
    notes: [],
    wateringHistory: ["2026-12-01"],
    updatedAt: "2026-12-02T10:01:00.000Z",
  });

  // The current IndexedDB snapshot is read after the network request.
  const resolved = resolveSyncedPlantRecords(
    [latestLocal],
    [serverResponse],
  );

  assert.equal(resolved[0].nickname, "Изменено во время sync");
  assert.deepEqual(resolved[0].notes, latestLocal.notes);
  assert.deepEqual(resolved[0].wateringHistory, ["2026-12-01", "2026-12-02"]);
});

test("sync resolution retains local-only records created during the cloud request", () => {
  const existingLocal = plant();
  const createdDuringSync = plant({
    id: "plant-created-during-sync",
    nickname: "Новое растение",
    createdAt: "2026-12-02T10:00:00.000Z",
    updatedAt: "2026-12-02T10:00:00.000Z",
  });
  const remote = plant({ nickname: "Обновлено на сервере" });

  const resolved = resolveSyncedPlantRecords(
    [existingLocal, createdDuringSync],
    [remote],
  );

  assert.deepEqual(
    resolved.map(item => item.id).sort(),
    ["plant-1", "plant-created-during-sync"],
  );
  assert.equal(
    resolved.find(item => item.id === "plant-created-during-sync")?.nickname,
    "Новое растение",
  );
});

test("sync resolution includes remote-only records on the current device", () => {
  const local = plant();
  const remoteOnly = plant({
    id: "plant-from-phone",
    nickname: "Добавлено на телефоне",
  });

  const resolved = resolveSyncedPlantRecords(
    [local],
    [local, remoteOnly],
  );

  assert.equal(resolved.length, 2);
  assert.equal(
    resolved.find(item => item.id === remoteOnly.id)?.nickname,
    "Добавлено на телефоне",
  );
});
