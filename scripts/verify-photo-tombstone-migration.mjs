import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const config = "worker/wrangler.toml";
const database = "plantcare-garden-data";
const remote = process.argv.includes("--remote");
const mode = remote ? "--remote" : "--local";
const suffix = remote ? "remote" : "local";
const userId = `__plantcare_tombstone_test_user_${suffix}__`;
const plantId = `__plantcare_tombstone_test_plant_${suffix}__`;
const photoId = `__plantcare_tombstone_test_photo_${suffix}__`;
const timestamp = "2026-01-01T00:00:00.000Z";

function execute(sql) {
  const output = execFileSync("npx", [
    "wrangler", "d1", "execute", database, mode, "--json",
    "--config", config, "--command", sql,
  ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const payload = JSON.parse(output);
  return Array.isArray(payload)
    ? payload.flatMap((entry) => Array.isArray(entry?.results) ? entry.results : [])
    : [];
}

function quote(value) {
  return "'" + String(value).replaceAll("'", "''") + "'";
}

let inserted = false;
try {
  const triggerRows = execute(
    "SELECT name FROM sqlite_schema WHERE type = 'trigger' AND name IN ('mark_removed_plant_photos','cleanup_removed_plant_photos','cleanup_replaced_plant_photo') ORDER BY name",
  );
  const triggerNames = triggerRows.map((row) => row.name);
  assert.ok(triggerNames.includes("mark_removed_plant_photos"), "tombstone trigger must exist");
  assert.ok(!triggerNames.includes("cleanup_removed_plant_photos"), "legacy gallery hard-delete trigger must be absent");
  assert.ok(!triggerNames.includes("cleanup_replaced_plant_photo"), "legacy replacement hard-delete trigger must be absent");

  execute(`INSERT INTO app_users (id, email, created_at, updated_at)
    VALUES (${quote(userId)}, ${quote(userId + "@invalid.test")}, ${quote(timestamp)}, ${quote(timestamp)})`);
  execute(`INSERT INTO plants (
      id, user_id, nickname, watering_interval, fertilizing_interval,
      added_at, location, created_at, updated_at, photo_ids
    ) VALUES (
      ${quote(plantId)}, ${quote(userId)}, 'migration-test', 7, 30,
      ${quote(timestamp)}, 'migration-test', ${quote(timestamp)}, ${quote(timestamp)}, ${quote(JSON.stringify([photoId]))}
    )`);
  execute(`INSERT INTO plant_photos (
      id, user_id, plant_id, photo_blob, mime_type, width, height,
      byte_size, created_at, updated_at
    ) VALUES (
      ${quote(photoId)}, ${quote(userId)}, ${quote(plantId)}, X'010203',
      'image/png', 1, 1, 3, ${quote(timestamp)}, ${quote(timestamp)}
    )`);
  inserted = true;

  execute(`UPDATE plants SET photo_ids = '[]', updated_at = ${quote(timestamp)} WHERE id = ${quote(plantId)}`);
  const rows = execute(`SELECT deleted_at, length(photo_blob) AS blob_bytes
    FROM plant_photos WHERE id = ${quote(photoId)}`);
  assert.equal(rows.length, 1, "photo row must remain after removing its gallery reference");
  assert.ok(rows[0].deleted_at, "removed photo must receive a deletion timestamp");
  assert.equal(Number(rows[0].blob_bytes), 3, "photo Blob bytes must remain intact");

  console.log(`Photo tombstone integration check passed (${mode}): removed gallery reference marks deleted_at and preserves photo_blob bytes.`);
} finally {
  if (inserted) {
    execute(`DELETE FROM plant_photos WHERE id = ${quote(photoId)}`);
    execute(`DELETE FROM plants WHERE id = ${quote(plantId)}`);
    execute(`DELETE FROM app_users WHERE id = ${quote(userId)}`);
  }
}
