import assert from "node:assert/strict";
import test from "node:test";

import { mergePhotoDeletionTombstones } from "../src/features/garden/model/photoGallery.ts";

test("removed gallery photos remain tombstoned for cross-device sync", () => {
  const result = mergePhotoDeletionTombstones(
    ["photo-deleted-earlier"],
    ["photo-removed-now"],
    ["photo-still-active"],
  );

  assert.deepEqual(result, [
    "photo-deleted-earlier",
    "photo-removed-now",
  ]);
});

test("active gallery photos are never included in deletion tombstones", () => {
  const result = mergePhotoDeletionTombstones(
    ["photo-kept", "photo-deleted"],
    ["photo-newly-removed", "photo-kept"],
    ["photo-kept"],
  );

  assert.deepEqual(result, [
    "photo-deleted",
    "photo-newly-removed",
  ]);
});
