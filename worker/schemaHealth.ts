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

export type D1SchemaColumns = Record<string, readonly string[]>;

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
 * Inspect only table/column names. No user rows or account data are read.
 * This catches a Worker deployment whose matching D1 migrations were not
 * applied before any sync request can write to the database.
 */
export async function inspectD1Schema(db: D1Database): Promise<{
  ready: boolean;
  missingColumns: string[];
}> {
  const tables = Object.keys(REQUIRED_D1_COLUMNS);
  const entries = await Promise.all(tables.map(async table => {
    const result = await db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all<{ name: string }>();
    return [table, result.results.map(column => column.name)] as const;
  }));
  const actual = Object.fromEntries(entries) as D1SchemaColumns;
  const missingColumns = findMissingD1Columns(actual);
  return { ready: missingColumns.length === 0, missingColumns };
}
