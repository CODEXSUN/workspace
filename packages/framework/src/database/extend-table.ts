import type { ColumnDefinitionBuilder } from "kysely";
import type { MigrationDb } from "./connection.ts";
import { COMMON_COLUMNS } from "./create-table.ts";

/** [column, SQL type, optional builder], e.g. ["name", "varchar(190)", (c) => c.notNull()]. */
export type ColumnSpec = [
  string,
  string,
  ((column: ColumnDefinitionBuilder) => ColumnDefinitionBuilder)?,
];

/**
 * For a module whose table is created by someone else (e.g. users on the platform's cx_users): adds every common
 * column and module column that is missing. Existing columns are never changed. Safe to run on any database.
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
  for (const [column, type, build] of [...columns, ...COMMON_COLUMNS]) {
    if (existing.has(column)) continue;
    await db.schema
      .alterTable(name)
      .addColumn(column, type as never, build ?? ((c) => c))
      .execute();
  }
}
