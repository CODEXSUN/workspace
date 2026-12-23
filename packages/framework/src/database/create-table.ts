import type { ColumnDefinitionBuilder, CreateTableBuilder } from "kysely";
import { type MigrationDb, sql } from "./connection.ts";

type Build = (column: ColumnDefinitionBuilder) => ColumnDefinitionBuilder;

/**
 * The common columns every table has (fixed standard), in this order:
 * id (internal) · uuid (8, public) · <module columns> · is_active · created_by · updated_by · created_at · updated_at · deleted_at
 */
export const COMMON_COLUMNS: Array<[string, string, Build]> = [
  ["is_active", "boolean", (column) => column.notNull().defaultTo(true)],
  ["created_by", "char(8)", (column) => column],
  ["updated_by", "char(8)", (column) => column],
  ["created_at", "timestamp", (column) => column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`)],
  ["updated_at", "timestamp", (column) => column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`)],
  ["deleted_at", "timestamp", (column) => column],
];

/**
 * Creates a module table with all common columns. `build` adds only the module's own columns.
 *
 *   createTable(db, "texlabs_samples", (table) => table.addColumn("code", "varchar(190)", (c) => c.notNull()))
 */
export async function createTable(
  db: MigrationDb,
  name: string,
  build: (table: CreateTableBuilder<string, never>) => CreateTableBuilder<string, never>,
): Promise<void> {
  let table = db.schema
    .createTable(name)
    .ifNotExists()
    .addColumn("id", "integer", (column) => column.primaryKey().autoIncrement())
    .addColumn("uuid", "char(8)", (column) =>
      column.notNull().unique(),
    ) as unknown as CreateTableBuilder<string, never>;
  table = build(table);
  for (const [column, type, apply] of COMMON_COLUMNS) {
    table = table.addColumn(column, type as never, apply);
  }
  await table.execute();
}
