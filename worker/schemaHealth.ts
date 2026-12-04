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
} as const;

export const REQUIRED_D1_TABLES = ["user", "session", "account", "verification"] as const;

export const REQUIRED_D1_TRIGGERS = {
  plants: ["mark_removed_plant_photos"],
} as const;

export const FORBIDDEN_D1_TRIGGERS = {
  plants: ["cleanup_removed_plant_photos", "cleanup_replaced_plant_photo"],
} as const;

export type D1SchemaColumns = Record<string, readonly string[]>;

export function findMissingD1Tables(actual: readonly string[]): string[] {
  const existing = new Set(actual);
  return REQUIRED_D1_TABLES.filter(table => !existing.has(table));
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
  return {
    ready: missingTables.length === 0 && missingColumns.length === 0 && missingTriggers.length === 0 && unsafeTriggers.length === 0,
    missingTables: [...missingTables],
    missingColumns,
    missingTriggers,
    unsafeTriggers,
  };
}
