import type { ColumnSpec } from "./columns.ts";
import { type MigrationDb, sql } from "./connection.ts";
import { physicalTable } from "./prefix.ts";

export const uniqueLiveColumnName = (name: string) => `${name}_live`;

function uniqueSpecs(columns: ColumnSpec[]) {
  return columns.filter(([, , , options]) => options?.unique);
}

async function tableColumns(db: MigrationDb, table: string) {
  const found = (await db.introspection.getTables()).find((item) => item.name === table);
  return new Set(found?.columns.map((column) => column.name) ?? []);
}

/** Moves existing unique indexes to generated values that are NULL for soft-deleted rows. */
export async function moveUniqueIndexesToLive(
  db: MigrationDb,
  name: string,
  columns: ColumnSpec[],
): Promise<void> {
  const table = physicalTable(name);
  let existing = await tableColumns(db, table);
  for (const [column, type, , options] of uniqueSpecs(columns)) {
    const live = uniqueLiveColumnName(column);
    if (!existing.has(live)) {
      await db.schema
        .alterTable(table)
        .addColumn(live, options?.hash ? "char(64)" : (type as never), (builder) =>
          builder.generatedAlwaysAs(liveUniqueExpression(column, options?.hash)).stored(),
        )
        .execute();
      existing = await tableColumns(db, table);
    }
    await db.schema.dropIndex(`uq_${column}`).ifExists().on(table).execute();
    await db.schema
      .createIndex(`uq_${column}`)
      .ifNotExists()
      .on(table)
      .column(live)
      .unique()
      .execute();
  }
}

/** Restores ordinary unique indexes and removes the live generated columns on migration rollback. */
export async function restoreUniqueIndexesForAllRows(
  db: MigrationDb,
  name: string,
  columns: ColumnSpec[],
): Promise<void> {
  const table = physicalTable(name);
  let existing = await tableColumns(db, table);
  for (const [column, , , options] of uniqueSpecs(columns)) {
    await db.schema.dropIndex(`uq_${column}`).ifExists().on(table).execute();
    await db.schema
      .createIndex(`uq_${column}`)
      .ifNotExists()
      .on(table)
      .column(options?.hash ? `${column}_unique_digest` : column)
      .unique()
      .execute();
    const live = uniqueLiveColumnName(column);
    if (existing.has(live)) {
      await db.schema.alterTable(table).dropColumn(live).execute();
      existing = await tableColumns(db, table);
    }
  }
}

export function liveUniqueExpression(column: string, hash = false) {
  return hash
    ? sql`IF(${sql.ref("deleted_at")} IS NULL, sha2(${sql.ref(column)}, 256), NULL)`
    : sql`IF(${sql.ref("deleted_at")} IS NULL, ${sql.ref(column)}, NULL)`;
}
