import type { ColumnSpec } from "./columns.ts";
import type { MigrationDb } from "./connection.ts";
import { addIndexes, COMMON_COLUMNS } from "./create-table.ts";
import { physicalTable } from "./prefix.ts";

async function columnsOf(db: MigrationDb, name: string) {
  const table = (await db.introspection.getTables()).find((item) => item.name === name);
  return table ? new Set(table.columns.map((column) => column.name)) : undefined;
}

/**
 * For a module whose table is created by someone else (e.g. users on the platform's cx_users): adds every common
 * column and module column that is missing. Existing columns are never changed. Safe to run on any database.
 */
export async function extendTable(
  db: MigrationDb,
  name: string,
  columns: ColumnSpec[],
): Promise<void> {
  const real = physicalTable(name);
  const existing = await columnsOf(db, real);
  if (!existing)
    throw new Error(`extendTable: table ${real} does not exist (its owner must create it first).`);
  for (const [column, type, build] of [...columns, ...COMMON_COLUMNS]) {
    if (existing.has(column)) continue;
    await db.schema
      .alterTable(real)
      .addColumn(column, type as never, build ?? ((c) => c))
      .execute();
  }
  await addIndexes(db, real, columns);
}

/** The down step of a "change" migration: drops the columns it added (only those that exist). */
export async function dropColumns(db: MigrationDb, name: string, columns: string[]): Promise<void> {
  const real = physicalTable(name);
  const existing = await columnsOf(db, real);
  for (const column of columns)
    if (existing?.has(column)) await db.schema.alterTable(real).dropColumn(column).execute();
}
