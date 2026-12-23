import type { ColumnDefinitionBuilder } from "kysely";
import type { MigrationDb } from "../database.ts";

/** [column, SQL type, optional builder], e.g. ["name", "varchar(190)", (c) => c.notNull()]. */
export type ColumnSpec = [
  string,
  string,
  ((column: ColumnDefinitionBuilder) => ColumnDefinitionBuilder)?,
];

/**
 * For a module whose table is owned by someone else (e.g. users on the platform's cx_users): adds only the columns
 * that are missing, so the module still owns "what columns my fields need". Safe to run on any database.
 */
export async function extendTable(
  db: MigrationDb,
  name: string,
  columns: ColumnSpec[],
): Promise<void> {
  const tables = await db.introspection.getTables();
  const table = tables.find((item) => item.name === name);
  if (!table)
    throw new Error(`extendTable: table ${name} does not exist (its owner must create it first).`);
  const existing = new Set(table.columns.map((column) => column.name));
  for (const [column, type, build] of columns) {
    if (existing.has(column)) continue;
    await db.schema
      .alterTable(name)
      .addColumn(column, type as never, build ?? ((c) => c))
      .execute();
  }
}
