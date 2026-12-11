import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { normalizeGlobalCareNote } from "../worker/globalNotes.ts";

test("normalizes a valid global care note and preserves a deletion tombstone", () => {
  const note = normalizeGlobalCareNote({
    id: "note-1",
    date: "2026-12-09",
    content: "  Обработала растения от клеща  ",
    createdAt: "2026-12-09T08:00:00.000Z",
    updatedAt: "2026-12-09T09:00:00.000Z",
    deletedAt: "2026-12-09T10:00:00.000Z",
  });
  assert.deepEqual(note, {
    id: "note-1",
    date: "2026-12-09",
    content: "Обработала растения от клеща",
    createdAt: "2026-12-09T08:00:00.000Z",
    updatedAt: "2026-12-09T09:00:00.000Z",
    deletedAt: "2026-12-09T10:00:00.000Z",
  });
});

test("accepts an active note without a deletedAt field", () => {
  const note = normalizeGlobalCareNote({
    id: "note-2",
    date: "2026-12-09",
    content: "Полив",
    createdAt: "2026-12-09T08:00:00.000Z",
    updatedAt: "2026-12-09T09:00:00.000Z",
  });
  assert.equal(note?.deletedAt, null);
});

test("rejects malformed dates, empty content, and oversized note payloads", () => {
  const base = {
    id: "note-3",
    date: "2026-12-09",
    content: "Заметка",
    createdAt: "2026-12-09T08:00:00.000Z",
    updatedAt: "2026-12-09T09:00:00.000Z",
  };
  assert.equal(normalizeGlobalCareNote({ ...base, date: "09.12.2026" }), null);
  assert.equal(normalizeGlobalCareNote({ ...base, date: "2026-02-31" }), null);
  assert.equal(normalizeGlobalCareNote({ ...base, date: "2026-13-01" }), null);
  assert.equal(normalizeGlobalCareNote({ ...base, content: "   " }), null);
  assert.equal(normalizeGlobalCareNote({ ...base, content: "x".repeat(20_001) }), null);
  assert.equal(normalizeGlobalCareNote({ ...base, deletedAt: "not-a-date" }), null);
});


test("global notes client uses a real YYYY-MM-DD digit pattern for read, add and edit", () => {
  const source = readFileSync("src/app/components/GlobalNotesScreen.tsx", "utf8");
  const validDatePattern = String.raw`/^\d{4}-\d{2}-\d{2}$/`;
  assert.equal(source.split(validDatePattern).length - 1, 3);
  assert.equal(source.includes(String.raw`/^\\d{4}`), false);
});


test("global notes sync refuses acknowledgement before the local account snapshot is ready", () => {
  const source = readFileSync("src/app/components/GlobalNotesScreen.tsx", "utf8");
  const sync = source.slice(
    source.indexOf("const syncCloud"),
    source.indexOf("useEffect(() => {", source.indexOf("const syncCloud")),
  );
  assert.match(sync, /!ready/);
  assert.match(sync, /!accountReady/);
  assert.match(sync, /accountMismatch/);
});


test("local-only note recovery reads the recorded owner scope without contacting the cloud", () => {
  const source = readFileSync("src/app/components/GlobalNotesScreen.tsx", "utf8");
  const localOnlyStart = source.indexOf("if (localOnlyRead)");
  const localOnlyEnd = source.indexOf("} else if (userId && !accountMismatch)", localOnlyStart);
  assert.ok(localOnlyStart > -1 && localOnlyEnd > localOnlyStart);
  const localOnlyBranch = source.slice(localOnlyStart, localOnlyEnd);
  assert.match(source, /localOnlyRead = !userId \|\| accountMismatch \|\| accountOwnershipNeedsConfirmation/);
  assert.match(localOnlyBranch, /getMetaValue<unknown>\(ownerScopedKey\)/);
  assert.match(localOnlyBranch, /getMetaValue<unknown>\(STORAGE_KEY\)/);
  assert.doesNotMatch(localOnlyBranch, /requestCloudNotes/);

  const app = readFileSync("src/app/App.tsx", "utf8");
  assert.match(app, /initialSyncReady,\s*accountMismatch,\s*accountOwnershipNeedsConfirmation,/);
});


test("global notes remain unready when any required IndexedDB read fails", () => {
  const source = readFileSync("src/app/components/GlobalNotesScreen.tsx", "utf8");
  const loader = source.slice(
    source.indexOf("let localSnapshotLoaded = false"),
    source.indexOf("useEffect(() => {", source.indexOf("let localSnapshotLoaded = false")),
  );

  assert.match(loader, /localSnapshotLoaded = false/);
  assert.match(loader, /localSnapshotLoaded = true/);
  assert.match(loader, /if \(active && localSnapshotLoaded\) setReadyContext\(contextKey\)/);
  assert.doesNotMatch(loader, /finally \{\s*if \(active\) setReadyContext/);
});


test("unclaimed global note edits and imports stay local until ownership is confirmed", () => {
  const source = readFileSync("src/app/components/GlobalNotesScreen.tsx", "utf8");
  const commitStart = source.indexOf("const commit = useCallback");
  const addStart = source.indexOf("const addNote", commitStart);
  const commit = source.slice(commitStart, addStart);
  const replaceStart = source.indexOf("const replaceNotes = useCallback");
  const clearStart = source.indexOf("const clearLocalNotes", replaceStart);
  const replace = source.slice(replaceStart, clearStart);

  assert.match(commit, /!accountMismatch && !accountOwnershipNeedsConfirmation/);
  assert.match(commit, /accountOwnershipNeedsConfirmation/);
  assert.match(replace, /!accountMismatch && !accountOwnershipNeedsConfirmation/);
  assert.match(replace, /accountOwnershipNeedsConfirmation/);
});


test("notes edited during account mismatch stay in the shared local-only bucket", () => {
  const source = readFileSync("src/app/components/GlobalNotesScreen.tsx", "utf8");
  const commitStart = source.indexOf("const commit = useCallback");
  const addStart = source.indexOf("const addNote", commitStart);
  const commit = source.slice(commitStart, addStart);
  const replaceStart = source.indexOf("const replaceNotes = useCallback");
  const clearStart = source.indexOf("const clearLocalNotes", replaceStart);
  const replace = source.slice(replaceStart, clearStart);

  assert.match(commit, /targetStorageKey = localOnlyRead \? STORAGE_KEY : storageKey/);
  assert.match(commit, /setMetaValue\(targetStorageKey, normalized\)/);
  assert.match(replace, /targetStorageKey = localOnlyRead \? STORAGE_KEY : storageKey/);
  assert.match(replace, /getMetaValue<unknown>\(targetStorageKey\)/);
});


test("global note edits and imports cannot overwrite a snapshot that is still loading", () => {
  const source = readFileSync("src/app/components/GlobalNotesScreen.tsx", "utf8");
  const commitStart = source.indexOf("const commit = useCallback");
  const addStart = source.indexOf("const addNote", commitStart);
  const commit = source.slice(commitStart, addStart);
  const replaceStart = source.indexOf("const replaceNotes = useCallback");
  const clearStart = source.indexOf("const clearLocalNotes", replaceStart);
  const replace = source.slice(replaceStart, clearStart);

  assert.match(commit, /if \(!ready\)/);
  assert.match(commit, /Изменение не сохранено/);
  assert.match(replace, /if \(!ready\)/);
  assert.match(replace, /Импорт заметок временно заблокирован/);
});
