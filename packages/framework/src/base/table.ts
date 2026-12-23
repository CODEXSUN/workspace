import type { CreateTableBuilder } from "kysely";
import { type MigrationDb, sql } from "../database.ts";

/**
 * Creates a module table with the columns every table has: id (internal), uuid (public), created_at, updated_at,
 * and deleted_at (soft delete). `build` adds the module's own columns.
 */
export async function createBaseTable(
  db: MigrationDb,
  name: string,
  build: (table: CreateTableBuilder<string, never>) => CreateTableBuilder<string, never>,
): Promise<void> {
  let table = db.schema
    .createTable(name)
    .ifNotExists()
    .addColumn("id", "integer", (column) => column.primaryKey().autoIncrement())
    .addColumn("uuid", "char(36)", (column) =>
      column.notNull().unique(),
    ) as unknown as CreateTableBuilder<string, never>;
  table = build(table);
  await table
    .addColumn("created_at", "timestamp", (column) =>
      column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
    )
    .addColumn("updated_at", "timestamp", (column) =>
      column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
    )
    .addColumn("deleted_at", "timestamp")
    .execute();
}
