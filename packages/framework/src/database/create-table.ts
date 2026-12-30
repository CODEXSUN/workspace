import type { CreateTableBuilder } from "kysely";
import type { ColumnSpec } from "./columns.ts";
import { type MigrationDb, sql } from "./connection.ts";
import { physicalTable } from "./prefix.ts";
import { liveUniqueExpression, uniqueLiveColumnName } from "./unique-live.ts";

/**
 * The common columns every table has (fixed standard):
 * id (internal) · uuid (8, public) · deleted_at · <module columns> · is_active · created_by · updated_by · created_at · updated_at
 */
export const COMMON_COLUMNS: ColumnSpec[] = [
  ["is_active", "boolean", (column) => column.notNull().defaultTo(true)],
  ["created_by", "char(8)"],
  ["updated_by", "char(8)"],
  ["created_at", "timestamp", (column) => column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`)],
  ["updated_at", "timestamp", (column) => column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`)],
  ["deleted_at", "timestamp"],
];

type Table = CreateTableBuilder<string, never>;

/**
 * Creates a module table with all common columns. List only the module's own columns:
 *
 *   createTable(db, "texlabs_orders", [column.text("code"), column.date("ordered_on")])
 *
 * For anything the helpers cannot say (indexes, foreign keys), pass a builder instead: (table) => table.addColumn(…).
 */
export async function createTable(
  db: MigrationDb,
  name: string,
  columns: ColumnSpec[] | ((table: Table) => Table),
  options?: { defaultRow?: Record<string, unknown> },
): Promise<void> {
  const real = physicalTable(name);
  let table = db.schema
    .createTable(real)
    .ifNotExists()
    .addColumn("id", "integer", (column) => column.primaryKey().autoIncrement())
    .addColumn("uuid", "char(8)", (column) => column.notNull().unique())
    .addColumn("deleted_at", "timestamp") as unknown as Table;
  let parentTable: string | undefined;
  if (typeof columns === "function") table = columns(table);
  else
    for (const [column, type, build, options] of columns) {
      if (options?.parent) parentTable = options.parent;
      table = table.addColumn(column, type as never, build ?? ((c) => c));
      if (options?.hash)
        table = table.addColumn(`${column}_unique_digest`, "char(64)", (c) =>
          c.generatedAlwaysAs(sql`sha2(${sql.ref(column)}, 256)`).stored(),
        );
      if (options?.unique)
        table = table.addColumn(
          uniqueLiveColumnName(column),
          options.hash ? "char(64)" : (type as never),
          (c) => c.generatedAlwaysAs(liveUniqueExpression(column, options.hash)).stored(),
        );
    }
  if (parentTable) {
    table = table.addColumn("position", "integer", (column) => column.notNull().defaultTo(0));
    table = table.addForeignKeyConstraint(
      `fk_${real}_parent_id`,
      ["parent_id"] as never,
      physicalTable(parentTable),
      ["id"] as never,
    );
  }
  for (const [column, type, build] of COMMON_COLUMNS)
    if (column !== "deleted_at")
      table = table.addColumn(column, type as never, build ?? ((c) => c));
  await table.execute();
  if (Array.isArray(columns)) await addIndexes(db, real, columns);
  if (options?.defaultRow) {
    const exists = await db.selectFrom(real).select("id").where("id", "=", 1).executeTakeFirst();
    if (!exists) await db.insertInto(real).values({ id: 1, ...options.defaultRow } as never).execute();
  }
}

/** The down step of a createTable migration: drops the table (and its data). Plain name; the prefix is added. */
export async function dropTable(db: MigrationDb, name: string): Promise<void> {
  await db.schema.dropTable(physicalTable(name)).ifExists().execute();
}

/** Indexes the columns that ask for one (links to other records): <table>_<column>. Safe to run again. */
export async function addIndexes(
  db: MigrationDb,
  table: string,
  columns: ColumnSpec[],
): Promise<void> {
  for (const [column, , , options] of columns) {
    if (options?.index || options?.unique) {
      const indexedColumn = options.unique ? uniqueLiveColumnName(column) : column;
      let index = db.schema
        .createIndex(options.unique ? `uq_${column}` : `${table}_${column}`)
        .ifNotExists()
        .on(table)
        .column(indexedColumn);
      if (options.unique) index = index.unique();
      await index.execute();
    }
  }
}

/** Adds an idempotent composite unique index to a module table. */
export async function addUniqueIndex(db: MigrationDb, table: string, name: string, columns: string[]): Promise<void> {
  await db.schema.createIndex(name).ifNotExists().on(physicalTable(table)).columns(columns as never).unique().execute();
}
