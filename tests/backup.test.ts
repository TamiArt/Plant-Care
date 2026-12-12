import assert from "node:assert/strict";
import test from "node:test";
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { createBackup, createWateringSnapshots, mergeBackupPlants, parseBackup, serializeBackup, MAX_BACKUP_FILE_BYTES, validateBackupFileSize } from "../src/features/backup/backup.ts";
import type { UserPlant } from "../src/features/garden/types.ts";
import type { BackupGlobalNote } from "../src/features/backup/backup.ts";

const plant: UserPlant = {
  id: "plant-1",
  catalogId: "monstera",
  nickname: "Моя монстера",
  photo: "data:image/png;base64,example",
  photoId: null,
  photoIds: [],
  deletedPhotoIds: [],
  wateringInterval: 7,
  wateringHistory: ["2026-07-20"],
  mistingHistory: ["2026-07-21"],
  fertilizingInterval: 30,
  fertilizingHistory: ["2026-07-01"],
  addedAt: "2026-06-01",
  createdAt: "2026-06-01T00:00:00.000Z",
  updatedAt: "2026-07-22T10:00:00.000Z",
  deletedAt: null,
  location: "home",
  notes: [{ id: "note-1", createdAt: "2026-07-22", content: "Новый лист" }],
  reminders: [{ id: "reminder-1", title: "Пересадить", date: "2026-08-10", done: false }],
};

test("serializes backups as readable multiline JSON for code editors", () => {
  const serialized = serializeBackup(createBackup([plant]));

  assert.match(serialized, /^\{\n  "app": "plantcare",/);
  assert.match(serialized, /\n  "plants": \[/);
  assert.doesNotThrow(() => JSON.parse(serialized));
});

test("serializes photo Base64 as short readable JSON chunks and restores the original bytes", async () => {
  const bytes = new Uint8Array(4096).map((_, index) => index % 251);
  const photo = {
    id: "photo-chunked",
    plantId: "plant-1",
    blob: new Blob([bytes.buffer as ArrayBuffer], { type: "image/jpeg" }),
    mimeType: "image/jpeg",
    width: 64,
    height: 64,
    createdAt: "2026-07-22T10:00:00.000Z",
  };
  const { createFullBackup, restoreBackupPhotos } = await import("../src/features/backup/backup.ts");
  const backup = await createFullBackup([{ ...plant, photoId: photo.id, photoIds: [photo.id] }], undefined, [], [photo]);
  const serialized = serializeBackup(backup);
  const raw = JSON.parse(serialized) as { version: number; photos: Array<{ dataBase64Chunks: string[] }> };

  assert.equal(raw.version, 5);
  assert.ok(raw.photos[0].dataBase64Chunks.length > 1);
  assert.ok(raw.photos[0].dataBase64Chunks.every(chunk => chunk.length <= 120));
  assert.match(serialized, /"dataBase64Chunks": \[\n\s+"[A-Za-z0-9+/]+=*",/);
  const parsed = parseBackup(raw);
  assert.equal(parsed.backup?.photos.length, 1);
  const restored = restoreBackupPhotos(parsed.backup!.photos);
  assert.deepEqual(new Uint8Array(await restored[0].blob.arrayBuffer()), bytes);
});

test("imports legacy v4 photo payloads stored as a single Base64 string", () => {
  const legacy = createBackup([{
    ...plant, photoId: "photo-v4", photoIds: ["photo-v4"],
  }], undefined, [], []);
  const v4 = {
    ...legacy,
    version: 4,
    photos: [{
      id: "photo-v4",
      plantId: "plant-1",
      mimeType: "image/png",
      width: 1,
      height: 1,
      createdAt: "2026-07-22T10:00:00.000Z",
      byteLength: 1,
      dataBase64: "AQ==",
    }],
  };
  const parsed = parseBackup(v4);
  assert.equal(parsed.backup?.photos[0].dataBase64, "AQ==");
  assert.equal(parsed.backup?.version, 5);
});

test("round-trips garden data, global notes and portable settings in full backup v5", () => {
  const globalNotes: BackupGlobalNote[] = [{
    id: "global-note-1",
    date: "2026-10-15",
    content: "Обработала все растения от клеща",
    createdAt: "2026-10-15T09:00:00.000Z",
    updatedAt: "2026-10-15T09:00:00.000Z",
  }, {
    id: "global-note-deleted",
    date: "2026-10-14",
    content: "Удалённая запись",
    createdAt: "2026-10-14T09:00:00.000Z",
    updatedAt: "2026-10-16T09:00:00.000Z",
    deletedAt: "2026-10-16T09:00:00.000Z",
  }];
  const original = createBackup([plant], {
    lastActiveTab: "garden",
  }, globalNotes);
  const result = parseBackup(JSON.parse(serializeBackup(original)));

  assert.equal(result.error, undefined);
  assert.deepEqual(result.backup?.plants, [plant]);
  assert.equal(result.backup?.settings.lastActiveTab, "garden");
  assert.equal(result.backup?.plants[0].photo, plant.photo);
  assert.deepEqual(result.backup?.plants[0].notes, plant.notes);
  assert.deepEqual(result.backup?.plants[0].reminders, plant.reminders);
  assert.deepEqual(result.backup?.globalNotes, globalNotes);
});

test("exports readable watering snapshots using the same status calculation as the garden", () => {
  const exportedAt = "2026-08-10T00:00:00.000Z";
  const snapshots = createWateringSnapshots([
    { ...plant, wateringHistory: ["2026-08-07"] },
    { ...plant, id: "tomorrow", wateringHistory: ["2026-08-04"] },
    { ...plant, id: "due", wateringHistory: ["2026-08-03"] },
    { ...plant, id: "overdue", wateringHistory: ["2026-08-01"] },
    { ...plant, id: "first-watering", wateringHistory: [] },
    { ...plant, id: "unordered", wateringHistory: ["2026-08-01", "2026-08-09"] },
  ], exportedAt);

  assert.deepEqual(snapshots.map(item => item.statusAtExport), [
    "Через 4 дн.",
    "Полейте завтра",
    "Полейте сегодня",
    "Просрочено 2 дн.",
    "Полейте сегодня",
    "Через 6 дн.",
  ]);
  assert.deepEqual(snapshots.map(item => item.statusColor), [
    "green", "yellow", "red", "red", "gray", "green",
  ]);
  assert.equal(snapshots[0].lastWateredDate, "2026-08-07");
  assert.equal(snapshots[0].intervalDays, 7);
  assert.equal(snapshots[0].daysUntil, 4);
  assert.equal(snapshots[0].calculatedAt, exportedAt);
});

test("includes watering snapshots in the serialized JSON without changing canonical plant history", () => {
  const backup = createBackup([plant]);
  const serialized = JSON.parse(serializeBackup(backup)) as {
    wateringSnapshots: Array<{ plantId: string; lastWateredDate: string; intervalDays: number; statusAtExport: string }>;
    plants: UserPlant[];
  };

  assert.equal(serialized.wateringSnapshots.length, 1);
  assert.equal(serialized.wateringSnapshots[0].plantId, plant.id);
  assert.equal(serialized.wateringSnapshots[0].lastWateredDate, "2026-07-20");
  assert.equal(serialized.wateringSnapshots[0].intervalDays, 7);
  assert.equal(typeof serialized.wateringSnapshots[0].statusAtExport, "string");
  assert.deepEqual(serialized.plants[0].wateringHistory, plant.wateringHistory);
});

test("migrates a legacy v1 backup without losing plants or compatibility", () => {
  const result = parseBackup({ version: 1, exportedAt: "2025-01-01T00:00:00.000Z", plants: [plant] });

  assert.equal(result.migratedFrom, 1);
  assert.equal(result.backup?.version, 5);
  assert.equal(result.backup?.photosIncluded, false);
  assert.equal(result.backup?.photosComplete, false);
  assert.deepEqual(result.backup?.photos, []);
  assert.equal(result.backup?.plants[0].nickname, "Моя монстера");
  assert.equal(result.backup?.settings.lastActiveTab, "home");
  assert.equal(result.backup?.globalNotes, undefined);
});

test("migrates legacy backup records with stable timestamps and photo metadata defaults", () => {
  const result = parseBackup({
    version: 1,
    plants: [{
      id: "legacy-plant",
      nickname: "Старое растение",
      addedAt: "2025-04-10",
      location: "home",
      photo: "data:image/png;base64,legacy",
    }],
  });

  const migrated = result.backup?.plants[0];
  assert.equal(migrated?.photoId, null);
  assert.deepEqual(migrated?.photoIds, []);
  assert.deepEqual(migrated?.deletedPhotoIds, []);
  assert.equal(migrated?.createdAt, "2025-04-10T00:00:00.000Z");
  assert.equal(migrated?.updatedAt, migrated?.createdAt);
  assert.equal(migrated?.deletedAt, null);
  assert.equal((migrated as UserPlant & { photo?: string })?.photo, "data:image/png;base64,legacy");
});

test("rejects unsupported and damaged backup files", () => {
  assert.equal(parseBackup({ version: 99, plants: [] }).backup, null);
  assert.equal(parseBackup({ app: "plantcare", version: 2, plants: [{ nickname: "Без ID" }] }).backup, null);
  assert.equal(parseBackup("not-json-object").backup, null);
});

test("merges backup plants by ID, preserving newer local fields and unioning care histories", () => {
  const current = {
    ...plant,
    nickname: "Локальное имя",
    updatedAt: "2026-07-24T10:00:00.000Z",
    wateringHistory: ["2026-07-20", "2026-07-23"],
  };
  const archived = {
    ...plant,
    nickname: "Имя из архива",
    updatedAt: "2026-07-22T10:00:00.000Z",
    wateringHistory: ["2026-07-20", "2026-07-21"],
  };
  const incoming = [archived, { ...plant, id: "plant-2", nickname: "Второе растение" }];
  const result = mergeBackupPlants([current], incoming);

  assert.equal(result.addedCount, 1);
  assert.deepEqual(result.plants.map(item => item.id), ["plant-1", "plant-2"]);
  assert.equal(result.plants[0].nickname, "Локальное имя");
  assert.deepEqual(result.plants[0].wateringHistory, ["2026-07-20", "2026-07-21", "2026-07-23"]);
});

test("full backup round-trips binary photo Blobs and metadata", async () => {
  const bytes = new Uint8Array([0, 1, 2, 127, 128, 254, 255]);
  const photo = {
    id: "photo-1",
    plantId: "plant-1",
    blob: new Blob([bytes.buffer as ArrayBuffer], { type: "image/png" }),
    mimeType: "image/png",
    width: 120,
    height: 90,
    createdAt: "2026-07-22T10:00:00.000Z",
  };
  const { createFullBackup, restoreBackupPhotos } = await import("../src/features/backup/backup.ts");
  const backup = await createFullBackup([{ ...plant, photoId: "photo-1", photoIds: ["photo-1"] }], undefined, [], [photo]);
  const parsed = parseBackup(JSON.parse(serializeBackup(backup)));
  assert.equal(parsed.backup?.photosIncluded, true);
  assert.equal(parsed.backup?.photos.length, 1);
  const restored = restoreBackupPhotos(parsed.backup!.photos);
  assert.equal(restored[0].blob.size, bytes.length);
  assert.equal(restored[0].blob.type, "image/png");
  assert.deepEqual(new Uint8Array(await restored[0].blob.arrayBuffer()), bytes);
});

test("full backup refuses to export a referenced photo when its Blob is missing", async () => {
  const { createFullBackup } = await import("../src/features/backup/backup.ts");
  await assert.rejects(
    () => createFullBackup([{ ...plant, photoId: "missing-photo", photoIds: ["missing-photo"] }], undefined, [], []),
    /Не найдена локальная фотография/,
  );
});

test("rejects damaged binary photo payloads before restore", () => {
  const invalid = {
    app: "plantcare",
    version: 3,
    plants: [{ ...plant, photoId: "photo-1", photoIds: ["photo-1"] }],
    photos: [{
      id: "photo-1",
      plantId: "plant-1",
      mimeType: "image/png",
      width: 1,
      height: 1,
      createdAt: "2026-07-22T10:00:00.000Z",
      byteLength: 2,
      dataBase64: "AQ==",
    }],
  };
  assert.equal(parseBackup(invalid).backup, null);
});

test("rejects a v3 backup that omits a referenced photo", () => {
  const invalid = {
    app: "plantcare",
    version: 3,
    plants: [{ ...plant, photoId: "photo-missing", photoIds: ["photo-missing"] }],
    photos: [],
  };
  assert.equal(parseBackup(invalid).backup, null);
});

test("legacy backup import preserves existing local photo Blobs", async () => {
  const { getGardenDb } = await import("../src/features/garden/repository/gardenDb.ts");
  const { clearLocalGarden, getAllPlantPhotos, importGardenBackup } = await import(
    "../src/features/garden/repository/gardenRepository.ts"
  );
  const originalBytes = new Uint8Array([1, 2, 3, 4]);
  const staleBackupBytes = new Uint8Array([9, 9, 9, 9]);

  await clearLocalGarden();
  try {
    const database = await getGardenDb();
    await database.put("photos", {
      id: "legacy-existing-photo",
      plantId: plant.id,
      blob: new Blob([originalBytes], { type: "image/png" }),
      mimeType: "image/png",
      width: 2,
      height: 2,
      createdAt: "2026-07-20T10:00:00.000Z",
    });

    const result = await importGardenBackup(
      [plant],
      [{
        id: "legacy-existing-photo",
        plantId: plant.id,
        blob: new Blob([staleBackupBytes], { type: "image/png" }),
        mimeType: "image/png",
        width: 2,
        height: 2,
        createdAt: "2026-07-19T10:00:00.000Z",
      }],
      "replace",
      false,
    );

    const photos = await getAllPlantPhotos();
    assert.deepEqual(result, { importedPlantCount: 1, importedPhotoCount: 0 });
    assert.equal(photos.length, 1);
    assert.deepEqual(
      new Uint8Array(await photos[0].blob.arrayBuffer()),
      originalBytes,
      "an incomplete legacy backup must not clear or overwrite an existing local Blob",
    );
  } finally {
    await clearLocalGarden();
  }
});


test("full backup v5 excludes unreferenced and deleted-plant photo Blobs", async () => {
  const active = { ...plant, photoId: "photo-active", photoIds: ["photo-active"] };
  const deleted = { ...plant, id: "deleted-plant", photoId: null, photoIds: [], deletedAt: "2026-08-01T00:00:00.000Z" };
  const bytes = new Uint8Array([4, 5, 6]);
  const photo = (id: string, plantId: string) => ({
    id, plantId, blob: new Blob([bytes.buffer as ArrayBuffer], { type: "image/png" }),
    mimeType: "image/png", width: 1, height: 1, createdAt: "2026-07-22T10:00:00.000Z",
  });
  const { createFullBackup } = await import("../src/features/backup/backup.ts");
  const backup = await createFullBackup([active, deleted], undefined, [], [
    photo("photo-active", "plant-1"),
    photo("photo-unreferenced", "plant-1"),
    photo("photo-deleted-plant", "deleted-plant"),
  ]);
  const parsed = parseBackup(JSON.parse(serializeBackup(backup)));
  assert.equal(parsed.backup?.version, 5);
  assert.equal(parsed.backup?.photosComplete, true);
  assert.deepEqual(parsed.backup?.photos.map(item => item.id), [
    "photo-active",
  ]);
});

test("v3 photo backup is not treated as a complete IndexedDB photo archive", () => {
  const legacy = createBackup([plant], undefined, [], []);
  const v3 = { ...legacy, version: 3, photosComplete: undefined };
  const parsed = parseBackup(v3);
  assert.equal(parsed.backup?.photosIncluded, true);
  assert.equal(parsed.backup?.photosComplete, false);
});


test("legacy backup import preserves existing local photo Blobs", async () => {
  const { getGardenDb } = await import("../src/features/garden/repository/gardenDb.ts");
  const { clearLocalGarden, getAllPlantPhotos, importGardenBackup } = await import(
    "../src/features/garden/repository/gardenRepository.ts"
  );
  const originalBytes = new Uint8Array([1, 2, 3, 4]);
  const staleBackupBytes = new Uint8Array([9, 9, 9, 9]);

  await clearLocalGarden();
  try {
    const database = await getGardenDb();
    await database.put("photos", {
      id: "legacy-existing-photo",
      plantId: plant.id,
      blob: new Blob([originalBytes], { type: "image/png" }),
      mimeType: "image/png",
      width: 2,
      height: 2,
      createdAt: "2026-07-20T10:00:00.000Z",
    });

    const result = await importGardenBackup(
      [plant],
      [{
        id: "legacy-existing-photo",
        plantId: plant.id,
        blob: new Blob([staleBackupBytes], { type: "image/png" }),
        mimeType: "image/png",
        width: 2,
        height: 2,
        createdAt: "2026-07-19T10:00:00.000Z",
      }],
      "replace",
      false,
    );

    const photos = await getAllPlantPhotos();
    assert.deepEqual(result, { importedPlantCount: 1, importedPhotoCount: 0 });
    assert.equal(photos.length, 1);
    assert.deepEqual(
      new Uint8Array(await photos[0].blob.arrayBuffer()),
      originalBytes,
      "an incomplete legacy backup must not clear or overwrite an existing local Blob",
    );
  } finally {
    await clearLocalGarden();
  }
});


test("backup export and import share the same strict 100 MiB file-size limit", () => {
  assert.doesNotThrow(() => validateBackupFileSize(MAX_BACKUP_FILE_BYTES));
  assert.throws(() => validateBackupFileSize(MAX_BACKUP_FILE_BYTES + 1), /100 МБ/);
  assert.throws(() => validateBackupFileSize(Number.NaN), /100 МБ/);
});


test("v5 backup rejects a photo whose plantId differs from the active gallery owner", () => {
  const photo = {
    id: "photo-owned-by-plant-1",
    plantId: "plant-1",
    mimeType: "image/png",
    width: 1,
    height: 1,
    createdAt: "2026-07-22T10:00:00.000Z",
    byteLength: 3,
    dataBase64: "AQID",
  };
  const valid = createBackup([
    { ...plant, photoId: photo.id, photoIds: [photo.id] },
  ], undefined, [], [photo]);
  const corrupted = {
    ...valid,
    photos: [{ ...photo, plantId: "another-plant" }],
  };

  assert.equal(parseBackup(corrupted).backup, null);
});

test("v5 backup drops orphan photo rows even when their plant record exists", () => {
  const photo = {
    id: "orphan-photo",
    plantId: "plant-1",
    mimeType: "image/png",
    width: 1,
    height: 1,
    createdAt: "2026-07-22T10:00:00.000Z",
    byteLength: 3,
    dataBase64: "AQID",
  };
  const backup = createBackup([plant], undefined, [], [photo]);
  assert.equal(parseBackup(backup).backup?.photos.length, 0);

  const orphanWithUnknownPlant = {
    ...backup,
    photos: [{ ...photo, plantId: "missing-plant" }],
  };
  assert.equal(parseBackup(orphanWithUnknownPlant).backup, null);
});


test("complete v5 archive can be restored idempotently into an existing desktop garden", async () => {
  const { clearLocalGarden, getAllPlantRecords, getAllPlantPhotos, importGardenBackup } = await import(
    "../src/features/garden/repository/gardenRepository.ts"
  );
  const activePlants = Array.from({ length: 28 }, (_, index) => ({
    ...plant,
    id: `restore-active-${index + 1}`,
    nickname: `Растение ${index + 1}`,
    photoId: `restore-photo-${index + 1}`,
    photoIds: [`restore-photo-${index + 1}`],
  }));
  // Add six more active gallery references so the fixture models 34 visible photos.
  for (let index = 0; index < 6; index += 1) {
    activePlants[index] = {
      ...activePlants[index],
      photoIds: [
        ...activePlants[index].photoIds,
        `restore-photo-extra-${index + 1}`,
      ],
    };
  }
  const deletedPlants = Array.from({ length: 2 }, (_, index) => ({
    ...plant,
    id: `restore-deleted-${index + 1}`,
    nickname: `Удалённое растение ${index + 1}`,
    deletedAt: `2026-12-0${index + 1}T00:00:00.000Z`,
    photoId: `deleted-photo-missing-${index + 1}`,
    photoIds: [`deleted-photo-missing-${index + 1}`],
  }));
  const allPlants = [...activePlants, ...deletedPlants];
  const referencedIds = activePlants.flatMap(item => item.photoIds);
  const orphanIds = Array.from({ length: 19 }, (_, index) => `restore-orphan-${index + 1}`);
  const photoIds = [...referencedIds, ...orphanIds];
  const ownerByPhotoId = new Map<string, string>();
  for (const activePlant of activePlants) {
    for (const photoId of activePlant.photoIds) ownerByPhotoId.set(photoId, activePlant.id);
  }
  const bytes = new Uint8Array([7, 8, 9, 10]);
  const photos = photoIds.map((id, index) => ({
    id,
    plantId: ownerByPhotoId.get(id) ?? activePlants[index % activePlants.length].id,
    blob: new Blob([bytes], { type: "image/jpeg" }),
    mimeType: "image/jpeg",
    width: 2,
    height: 2,
    createdAt: `2026-12-11T08:${String(index).padStart(2, "0")}:00.000Z`,
  }));

  await clearLocalGarden();
  try {
    const first = await importGardenBackup(allPlants, photos, "merge", true);
    assert.equal(first.importedPlantCount, 30);
    assert.equal(first.importedPhotoCount, 34);
    assert.equal((await getAllPlantRecords()).length, 30);
    assert.equal((await getAllPlantPhotos()).length, 34);

    const second = await importGardenBackup(allPlants, photos, "merge", true);
    assert.deepEqual(second, { importedPlantCount: 0, importedPhotoCount: 0 });
    const restoredPhotos = await getAllPlantPhotos();
    assert.equal(restoredPhotos.length, 34);
    assert.ok(restoredPhotos.every(photo => photo.blob.size === bytes.length));
  } finally {
    await clearLocalGarden();
  }
});

test("complete archive repairs referenced photos and removes stale unreferenced Blobs", async () => {
  const { getGardenDb } = await import("../src/features/garden/repository/gardenDb.ts");
  const { clearLocalGarden, getAllPlantPhotos, importGardenBackup } = await import(
    "../src/features/garden/repository/gardenRepository.ts"
  );
  await clearLocalGarden();
  try {
    const database = await getGardenDb();
    await database.put("photos", {
      id: "repair-photo",
      plantId: plant.id,
      blob: new Blob([], { type: "image/jpeg" }),
      mimeType: "image/jpeg",
      width: 2,
      height: 2,
      createdAt: "2026-12-10T08:00:00.000Z",
    });
    await database.put("photos", {
      id: "keep-photo",
      plantId: plant.id,
      blob: new Blob([new Uint8Array([1, 2])], { type: "image/jpeg" }),
      mimeType: "image/jpeg",
      width: 2,
      height: 2,
      createdAt: "2026-12-10T08:00:00.000Z",
    });
    const validBlob = new Blob([new Uint8Array([3, 4, 5])], { type: "image/jpeg" });
    const result = await importGardenBackup([{
      ...plant, photoId: "repair-photo", photoIds: ["repair-photo"],
    }], [{
      id: "repair-photo", plantId: plant.id, blob: validBlob, mimeType: "image/jpeg",
      width: 2, height: 2, createdAt: "2026-12-09T08:00:00.000Z",
    }], "merge", true);
    const photos = await getAllPlantPhotos();
    assert.equal(result.importedPhotoCount, 1);
    assert.equal(photos.length, 1);
    assert.equal(photos.find(photo => photo.id === "repair-photo")?.blob.size, 3);
    assert.equal(photos.some(photo => photo.id === "keep-photo"), false);
  } finally {
    await clearLocalGarden();
  }
});
