export const REQUIRED_D1_COLUMNS = {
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
} as const;

export const REQUIRED_D1_TABLES = ["app_users", "plants", "plant_photos", "global_care_notes"] as const;

/** Better Auth tables stay in AUTH_DB; they are not required in the garden DB. */
export const REQUIRED_AUTH_D1_TABLES = ["user", "session", "account", "verification"] as const;

export const REQUIRED_AUTH_D1_COLUMNS = {
  user: ["id", "name", "email", "emailVerified", "createdAt", "updatedAt"],
  session: ["id", "expiresAt", "token", "createdAt", "updatedAt", "userId"],
  account: ["id", "accountId", "providerId", "userId", "password", "createdAt", "updatedAt"],
  verification: ["id", "identifier", "value", "expiresAt", "createdAt", "updatedAt"],
} as const;

export const REQUIRED_D1_TRIGGERS = {
  plants: ["mark_removed_plant_photos"],
} as const;

export const FORBIDDEN_D1_TRIGGERS = {
  plants: ["cleanup_removed_plant_photos", "cleanup_replaced_plant_photo"],
} as const;

export const EXPECTED_D1_MIGRATIONS = [
  "0001_initial.sql",
  "0002_photo_blob.sql",
  "0003_photo_gallery.sql",
  "0004_care_preferences.sql",
  "0004_photo_deletion_tombstones.sql",
  "0005_preserve_deleted_photo_tombstones.sql",
  "0006_photo_deletion_timestamp.sql",
  "0007_global_care_notes.sql",
] as const;

export const MIGRATION_HINTS: Record<string, string[]> = {
  "global_care_notes": ["0007_global_care_notes.sql"],
  "plants.photo_ids": ["0003_photo_gallery.sql"],
  "plants.deleted_photo_ids": ["0004_photo_deletion_tombstones.sql"],
  "plants.misting_enabled": ["0004_care_preferences.sql"],
  "plants.supplemental_light": ["0004_care_preferences.sql"],
  "plant_photos.deleted_at": ["0006_photo_deletion_timestamp.sql"],
  "mark_removed_plant_photos": ["0005_preserve_deleted_photo_tombstones.sql"],
  "cleanup_removed_plant_photos": ["0003_photo_gallery.sql", "0005_preserve_deleted_photo_tombstones.sql"],
  "cleanup_replaced_plant_photo": ["0003_photo_gallery.sql"],
};

export type D1SchemaColumns = Record<string, readonly string[]>;

export function normalizeMigrationName(value: string): string {
  const filename = value.split("/").pop() ?? value;
  return filename.endsWith(".sql") ? filename : `${filename}.sql`;
}

export function findPendingD1Migrations(applied: readonly string[]): string[] {
  const normalized = new Set(applied.map(normalizeMigrationName));
  return EXPECTED_D1_MIGRATIONS.filter(name => !normalized.has(name));
}

export function findDuplicateMigrationVersions(names: readonly string[]): string[] {
  const versions = new Map<string, string[]>();
  for (const name of names) {
    const version = (name.split("/").pop() ?? name).split("_")[0];
    const group = versions.get(version) ?? [];
    group.push(name);
    versions.set(version, group);
  }
  return [...versions.entries()]
    .filter(([, group]) => group.length > 1)
    .map(([version, group]) => `${version}: ${group.join(", ")}`);
}


/**
 * Duplicate numeric prefixes are a warning, not a reason to block D1 migrations.
 * Wrangler 4.120.0 orders by numeric prefix and uses a lexicographic filename
 * tiebreaker. The destructive 0002 migration and an observed schema/ledger
 * conflict remain hard blockers until the database is reconciled safely.
 */
export function shouldBlockMigrationExecution(
  pendingMigrations: readonly string[],
  migrationLedgerConflicts: readonly string[],
  migrationLedgerAvailable = true,
): boolean {
  return !migrationLedgerAvailable ||
    pendingMigrations.includes("0002_photo_blob.sql") ||
    migrationLedgerConflicts.length > 0;
}

export function findMigrationLedgerConflicts(
  appliedMigrations: readonly string[],
  plantPhotoColumns: readonly string[],
  actualTriggers: readonly string[],
): string[] {
  const applied = new Set(appliedMigrations.map(normalizeMigrationName));
  const migrationTwoRecorded = applied.has("0002_photo_blob.sql");
  const expectedMigrationTwoColumns = [
    "id", "user_id", "plant_id", "photo_blob", "mime_type",
    "width", "height", "byte_size", "created_at", "updated_at",
  ];
  const migrationTwoArtifactsPresent =
    plantPhotoColumns.length === expectedMigrationTwoColumns.length &&
    expectedMigrationTwoColumns.every(column => plantPhotoColumns.includes(column)) &&
    actualTriggers.includes("cleanup_replaced_plant_photo");

  if (!migrationTwoRecorded && migrationTwoArtifactsPresent) {
    return [
      "Обнаружены признаки выполнения 0002_photo_blob.sql: plant_photos.photo_blob и trigger cleanup_replaced_plant_photo существуют, но d1_migrations не отмечает 0002_photo_blob.sql применённой. Журнал и фактическая схема расходятся. Повторный запуск 0002 удалит и пересоздаст plant_photos; не запускайте Wrangler migrations apply и не выполняйте SQL этой миграции.",
    ];
  }

  return [];
}

export function findLikelyD1Migrations(
  missingColumns: readonly string[],
  missingTriggers: readonly string[],
  unsafeTriggers: readonly string[],
): string[] {
  const keys = [
    ...missingColumns,
    ...missingTriggers,
    ...unsafeTriggers,
  ];
  return [...new Set(keys.flatMap(key => MIGRATION_HINTS[key] ?? []))].sort();
}

export function isD1SchemaReady(input: {
  missingTables: readonly string[];
  missingColumns: readonly string[];
  missingTriggers: readonly string[];
  unsafeTriggers: readonly string[];
  migrationLedgerAvailable: boolean;
  pendingMigrations: readonly string[];
  migrationLedgerConflicts: readonly string[];
}): boolean {
  return input.missingTables.length === 0 &&
    input.missingColumns.length === 0 &&
    input.missingTriggers.length === 0 &&
    input.unsafeTriggers.length === 0 &&
    input.migrationLedgerAvailable &&
    input.pendingMigrations.length === 0 &&
    input.migrationLedgerConflicts.length === 0;
}

export function findMissingD1Tables(actual: readonly string[]): string[] {
  const existing = new Set(actual);
  return REQUIRED_D1_TABLES.filter(table => !existing.has(table));
}

export function findMissingAuthD1Tables(actual: readonly string[]): string[] {
  const existing = new Set(actual);
  return REQUIRED_AUTH_D1_TABLES.filter(table => !existing.has(table));
}

export function findMissingAuthD1Columns(
  actual: Record<string, readonly string[]>,
): string[] {
  const missing: string[] = [];
  for (const [table, requiredColumns] of Object.entries(REQUIRED_AUTH_D1_COLUMNS)) {
    const actualColumns = new Set(actual[table] ?? []);
    for (const column of requiredColumns) {
      if (!actualColumns.has(column)) missing.push(`${table}.${column}`);
    }
  }
  return missing;
}

/** Inspect Better Auth tables and the columns used by the configured email/password session flow. */
export async function inspectAuthD1Schema(db: D1Database): Promise<{
  ready: boolean;
  missingTables: string[];
  missingColumns: string[];
}> {
  const tableResult = await db.prepare(
    "SELECT name FROM sqlite_schema WHERE type = 'table'",
  ).all<{ name: string }>();
  const existingTables = tableResult.results.map(row => row.name);
  const missingTables = findMissingAuthD1Tables(existingTables);
  const entries = await Promise.all(Object.keys(REQUIRED_AUTH_D1_COLUMNS).map(async table => {
    const result = await db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all<{ name: string }>();
    return [table, result.results.map(column => column.name)] as const;
  }));
  const missingColumns = findMissingAuthD1Columns(Object.fromEntries(entries));
  return {
    ready: missingTables.length === 0 && missingColumns.length === 0,
    missingTables,
    missingColumns,
  };
}

export function findMissingD1Columns(
  actual: D1SchemaColumns,
): string[] {
  const missing: string[] = [];
  for (const [table, requiredColumns] of Object.entries(REQUIRED_D1_COLUMNS)) {
    const actualColumns = new Set(actual[table] ?? []);
    for (const column of requiredColumns) {
      if (!actualColumns.has(column)) missing.push(`${table}.${column}`);
    }
  }
  return missing;
}

/**
 * Inspect only schema metadata (columns and trigger definitions). No user rows or account data are read.
 * This catches a Worker deployment whose matching D1 migrations were not
 * applied before any sync request can write to the database.
 */
export function findD1TriggerIssues(actual: readonly string[]): {
  missingTriggers: string[];
  unsafeTriggers: string[];
} {
  const actualTriggers = new Set(actual);
  const missingTriggers = Object.values(REQUIRED_D1_TRIGGERS).flat()
    .filter(name => !actualTriggers.has(name));
  const unsafeTriggers = Object.values(FORBIDDEN_D1_TRIGGERS).flat()
    .filter(name => actualTriggers.has(name));
  return { missingTriggers, unsafeTriggers };
}

export async function inspectD1Schema(db: D1Database): Promise<{
  ready: boolean;
  missingTables: string[];
  missingColumns: string[];
  missingTriggers: string[];
  unsafeTriggers: string[];
  migrationLedgerAvailable: boolean;
  appliedMigrations: string[];
  pendingMigrations: string[];
  likelyMigrations: string[];
  migrationLedgerWarning: string | null;
  migrationSafetyWarnings: string[];
  duplicateMigrationVersions: string[];
  migrationLedgerConflicts: string[];
  migrationExecutionBlocked: boolean;
}> {
  const tables = Object.keys(REQUIRED_D1_COLUMNS);
  const [entries, triggerResult, tableResult] = await Promise.all([
    Promise.all(tables.map(async table => {
      const result = await db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all<{ name: string }>();
      return [table, result.results.map(column => column.name)] as const;
    })),
    db.prepare("SELECT name FROM sqlite_schema WHERE type = 'trigger' AND tbl_name = 'plants'").all<{ name: string }>(),
    db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all<{ name: string }>(),
  ]);
  const actual = Object.fromEntries(entries) as D1SchemaColumns;
  const existingTables = new Set(tableResult.results.map(table => table.name));
  const missingTables = findMissingD1Tables([...existingTables]);
  const missingColumns = findMissingD1Columns(actual);
  const { missingTriggers, unsafeTriggers } = findD1TriggerIssues(
    triggerResult.results.map(trigger => trigger.name),
  );

  let migrationLedgerAvailable = true;
  let appliedMigrations: string[] = [];
  let pendingMigrations: string[] = [];
  let migrationLedgerWarning: string | null = null;
  try {
    const migrationResult = await db.prepare(
      "SELECT name FROM d1_migrations ORDER BY id",
    ).all<{ name: string }>();
    appliedMigrations = migrationResult.results.map(row => normalizeMigrationName(row.name));
    pendingMigrations = findPendingD1Migrations(appliedMigrations);
  } catch {
    migrationLedgerAvailable = false;
    migrationLedgerWarning = "Не удалось прочитать таблицу истории d1_migrations. Сверьте историю миграций в Cloudflare D1; фактическая структура проверена отдельно.";
  }

  const likelyMigrations = findLikelyD1Migrations(
    [...missingTables, ...missingColumns],
    missingTriggers,
    unsafeTriggers,
  );
  const duplicateMigrationVersions = findDuplicateMigrationVersions(EXPECTED_D1_MIGRATIONS);
  const migrationLedgerConflicts = migrationLedgerAvailable
    ? findMigrationLedgerConflicts(
        appliedMigrations,
        actual.plant_photos ?? [],
        triggerResult.results.map(trigger => trigger.name),
      )
    : [];
  const migrationSafetyWarnings = [
    pendingMigrations.includes("0002_photo_blob.sql")
      ? "Миграция 0002_photo_blob.sql всё ещё числится ожидающей и содержит DROP TABLE IF EXISTS plant_photos. Общий запуск wrangler d1 migrations apply выполнит её вместе с остальными ожидающими миграциями и может удалить облачные фотографии. Не запускайте эту команду и не выполняйте 0002 вручную до отдельного плана сохранения данных и проверенной резервной копии."
      : "Миграция 0002_photo_blob.sql содержит DROP TABLE IF EXISTS plant_photos. Не запускайте её повторно вручную на рабочей базе без отдельного плана сохранения данных и проверенной резервной копии.",
    ...migrationLedgerConflicts,
  ];
  const migrationExecutionBlocked = shouldBlockMigrationExecution(
    pendingMigrations,
    migrationLedgerConflicts,
    migrationLedgerAvailable,
  );

  return {
    ready: isD1SchemaReady({ missingTables, missingColumns, missingTriggers, unsafeTriggers, migrationLedgerAvailable, pendingMigrations, migrationLedgerConflicts }),
    missingTables: [...missingTables],
    missingColumns,
    missingTriggers,
    unsafeTriggers,
    migrationLedgerAvailable,
    appliedMigrations,
    pendingMigrations,
    likelyMigrations,
    migrationLedgerWarning,
    migrationSafetyWarnings,
    duplicateMigrationVersions,
    migrationLedgerConflicts,
    migrationExecutionBlocked,
  };
}
