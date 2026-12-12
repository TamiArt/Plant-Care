import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const config = "worker/wrangler.toml";
const appDatabase = "plantcare-garden-data";
const authDatabase = "plantcare-db";

const wranglerConfig = readFileSync(config, "utf8");
const requiredBindings = [
  'binding = "AUTH_DB"',
  'database_name = "plantcare-db"',
  'database_id = "55937f6a-40ff-4cc9-bb5d-1ae53031e289"',
  'binding = "DB"',
  'database_name = "plantcare-garden-data"',
  'database_id = "4b4c5813-7736-4924-98fa-965912eb6319"',
];
const missingBindings = requiredBindings.filter((entry) => !wranglerConfig.includes(entry));
if (missingBindings.length) {
  throw new Error(`Refusing production deploy: reviewed D1 bindings or database UUIDs changed: ${missingBindings.join("; ")}`);
}

const expectedMigrations = [
  "0001_initial.sql",
  "0002_photo_blob.sql",
  "0003_photo_gallery.sql",
  "0004_care_preferences.sql",
  "0004_photo_deletion_tombstones.sql",
  "0005_preserve_deleted_photo_tombstones.sql",
  "0006_photo_deletion_timestamp.sql",
  "0007_global_care_notes.sql",
];

const requiredAppColumns = {
  app_users: ["id", "email", "created_at", "updated_at"],
  plants: [
    "id", "user_id", "catalog_id", "custom_name", "custom_latin_name",
    "custom_description", "custom_emoji", "nickname", "photo_id", "photo_ids",
    "deleted_photo_ids", "watering_interval", "watering_history", "misting_enabled",
    "misting_history", "fertilizing_interval", "fertilizing_history",
    "supplemental_light", "added_at", "location", "notes", "reminders",
    "external_taxon", "created_at", "updated_at", "deleted_at",
  ],
  plant_photos: [
    "id", "user_id", "plant_id", "photo_blob", "mime_type", "width",
    "height", "byte_size", "created_at", "updated_at", "deleted_at",
  ],
  global_care_notes: [
    "id", "user_id", "date", "content", "created_at", "updated_at", "deleted_at",
  ],
};

const requiredAuthColumns = {
  user: ["id", "name", "email", "emailVerified", "createdAt", "updatedAt"],
  session: ["id", "expiresAt", "token", "createdAt", "updatedAt", "userId"],
  account: ["id", "accountId", "providerId", "userId", "password", "createdAt", "updatedAt"],
  verification: ["id", "identifier", "value", "expiresAt", "createdAt", "updatedAt"],
};

function execute(database, sql) {
  const output = execFileSync("npx", [
    "wrangler", "d1", "execute", database, "--remote", "--json",
    "--config", config, "--command", sql,
  ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const payload = JSON.parse(output);
  const rows = Array.isArray(payload)
    ? payload.flatMap((entry) => Array.isArray(entry?.results) ? entry.results : [])
    : [];
  return rows;
}

function assertColumns(database, expected) {
  const queries = Object.keys(expected).map((table) =>
    `SELECT '${table}' AS table_name, name AS column_name FROM pragma_table_info('${table}')`
  );
  const rows = execute(database, queries.join(" UNION ALL "));
  const actual = new Map();
  for (const row of rows) {
    const columns = actual.get(row.table_name) ?? new Set();
    columns.add(row.column_name);
    actual.set(row.table_name, columns);
  }
  const missing = [];
  for (const [table, columns] of Object.entries(expected)) {
    for (const column of columns) {
      if (!actual.get(table)?.has(column)) missing.push(`${table}.${column}`);
    }
  }
  if (missing.length) {
    throw new Error(`${database}: required columns are missing: ${missing.join(", ")}`);
  }
}

if (!process.env.CLOUDFLARE_API_TOKEN || !process.env.CLOUDFLARE_ACCOUNT_ID) {
  throw new Error("Cloudflare D1 read credentials are missing.");
}

assertColumns(authDatabase, requiredAuthColumns);

const authTables = execute(
  authDatabase,
  "SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN ('user','session','account','verification') ORDER BY name",
).map((row) => row.name);
if (JSON.stringify(authTables) !== JSON.stringify(["account", "session", "user", "verification"])) {
  throw new Error(`Auth D1 required tables are incomplete: ${JSON.stringify(authTables)}`);
}

const authGardenTables = execute(
  authDatabase,
  "SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN ('plants','plant_photos','global_care_notes','app_users') ORDER BY name",
).map((row) => row.name);
if (authGardenTables.length > 0) {
  throw new Error(`Authentication D1 unexpectedly contains garden tables: ${authGardenTables.join(", ")}`);
}


const gardenSchemaObjects = execute(
  appDatabase,
  "SELECT type, name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name",
);
const gardenIsEmpty = gardenSchemaObjects.length === 1 &&
  gardenSchemaObjects[0].type === "table" &&
  gardenSchemaObjects[0].name === "_cf_KV";
if (gardenIsEmpty && process.argv.includes("--allow-empty-garden")) {
  console.log("Read-only production D1 preflight passed: plantcare-garden-data is empty (only Cloudflare _cf_KV exists); plantcare-db auth tables/columns are intact and no garden tables exist in AUTH_DB. No writes were performed.");
  process.exit(0);
}
if (!gardenSchemaObjects.some((object) => object.name === "d1_migrations")) {
  throw new Error(`Garden D1 has no migration ledger. Schema objects found: ${JSON.stringify(gardenSchemaObjects)}. Empty-database acceptance is available only with --allow-empty-garden.`);
}

const ledger = execute(appDatabase, "SELECT name FROM d1_migrations ORDER BY id")
  .map((row) => String(row.name ?? "").split("/").pop())
  .map((name) => name.endsWith(".sql") ? name : `${name}.sql`);

if (JSON.stringify(ledger) !== JSON.stringify(expectedMigrations)) {
  throw new Error(`Garden D1 migration ledger is not the exact expected chain: ${JSON.stringify(ledger)}`);
}

assertColumns(appDatabase, requiredAppColumns);

const appTables = execute(
  appDatabase,
  "SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN ('app_users','plants','plant_photos','global_care_notes') ORDER BY name",
).map((row) => row.name);
if (JSON.stringify(appTables) !== JSON.stringify(["app_users", "global_care_notes", "plant_photos", "plants"])) {
  throw new Error(`Garden D1 required tables are incomplete: ${JSON.stringify(appTables)}`);
}

const triggers = execute(
  appDatabase,
  "SELECT name, tbl_name FROM sqlite_schema WHERE type = 'trigger'",
);
const plantTriggers = triggers
  .filter((trigger) => trigger.tbl_name === "plants")
  .map((trigger) => trigger.name);
if (!plantTriggers.includes("mark_removed_plant_photos")) {
  throw new Error("Garden D1 is missing the mark_removed_plant_photos tombstone trigger.");
}
const unsafe = triggers
  .map((trigger) => trigger.name)
  .filter((name) =>
    ["cleanup_removed_plant_photos", "cleanup_replaced_plant_photo"].includes(name)
  );
if (unsafe.length) {
  throw new Error(`Garden D1 contains unsafe photo deletion triggers: ${unsafe.join(", ")}`);
}

const authForeignKeyIssues = execute(authDatabase, "PRAGMA foreign_key_check");
if (authForeignKeyIssues.length) {
  throw new Error(`Auth D1 foreign-key check failed: ${JSON.stringify(authForeignKeyIssues)}`);
}
const gardenForeignKeyIssues = execute(appDatabase, "PRAGMA foreign_key_check");
if (gardenForeignKeyIssues.length) {
  throw new Error(`Garden D1 foreign-key check failed: ${JSON.stringify(gardenForeignKeyIssues)}`);
}

console.log("Read-only production D1 preflight passed: exact garden migration ledger, required garden/auth tables and columns, safe photo tombstones, and no garden tables in AUTH_DB.");
