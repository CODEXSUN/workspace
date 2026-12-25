import { randomBytes } from "node:crypto";
import { createConnection, type RowDataPacket } from "mysql2/promise";
import type { Env } from "../env.ts";
import { createDatabase, type Database, sql } from "./connection.ts";
import type { Migration } from "./migrations.ts";

type ColumnShape = { type: string; nullable: boolean; defaultValue: string | null };
type IndexShape = { unique: boolean; columns: string[] };
export type TableShape = {
  name: string;
  kind: string;
  columns: Record<string, ColumnShape>;
  indexes: Record<string, IndexShape>;
};
export type CompareMigrationPlan = string[][][];

type ColumnRow = {
  tableName: string;
  columnName: string;
  columnType: string;
  nullable: "YES" | "NO";
  defaultValue: string | null;
};
type TableRow = { tableName: string; kind: string };
type IndexRow = {
  tableName: string;
  indexName: string;
  nonUnique: number;
  sequence: number;
  columnName: string | null;
  expression: string | null;
};
type LeftoverRow = RowDataPacket & { name: string };

function normalDefault(value: string | null) {
  if (value === null) return null;
  const trimmed = value.trim();
  if (trimmed.toUpperCase() === "NULL") return null;
  return /^current_timestamp(?:\(\d*\))?$/iu.test(trimmed) ? "current_timestamp" : trimmed;
}

/** Read MySQL/MariaDB schema facts directly; Kysely's introspection omits defaults and indexes. */
export async function readTableShapes(db: Database): Promise<TableShape[]> {
  const tableRows = await db
    .selectFrom("information_schema.tables")
    .select(["TABLE_NAME as tableName", "TABLE_TYPE as kind"])
    .where(({ eb, ref }) => eb(ref("TABLE_SCHEMA"), "=", eb.fn("database", [])))
    .execute();
  const columnRows = (await db
    .selectFrom("information_schema.columns")
    .select([
      "TABLE_NAME as tableName",
      "COLUMN_NAME as columnName",
      "COLUMN_TYPE as columnType",
      "IS_NULLABLE as nullable",
      "COLUMN_DEFAULT as defaultValue",
    ])
    .where(({ eb, ref }) => eb(ref("TABLE_SCHEMA"), "=", eb.fn("database", [])))
    .execute()) as ColumnRow[];
  const indexRows = (await db
    .selectFrom("information_schema.statistics")
    .select([
      "TABLE_NAME as tableName",
      "INDEX_NAME as indexName",
      "NON_UNIQUE as nonUnique",
      "SEQ_IN_INDEX as sequence",
      "COLUMN_NAME as columnName",
    ])
    .where(({ eb, ref }) => eb(ref("TABLE_SCHEMA"), "=", eb.fn("database", [])))
    .execute()) as IndexRow[];
  const result = new Map<string, TableShape>();
  for (const table of tableRows as TableRow[])
    result.set(table.tableName, {
      name: table.tableName,
      kind: table.kind,
      columns: {},
      indexes: {},
    });
  for (const column of columnRows) {
    const table = result.get(column.tableName);
    if (!table) continue;
    table.columns[column.columnName] = {
      type: column.columnType.toLowerCase(),
      nullable: column.nullable === "YES",
      defaultValue: normalDefault(column.defaultValue),
    };
  }
  const grouped = new Map<string, IndexRow[]>();
  for (const index of indexRows) {
    const key = `${index.tableName}\0${index.indexName}`;
    grouped.set(key, [...(grouped.get(key) ?? []), index]);
  }
  for (const rows of grouped.values()) {
    const first = rows[0];
    if (!first) continue;
    const table = result.get(first.tableName);
    if (!table) continue;
    table.indexes[first.indexName] = {
      unique: first.nonUnique === 0,
      columns: rows
        .sort((a, b) => a.sequence - b.sequence)
        .map((row) => row.columnName ?? "<expression>"),
    };
  }
  return [...result.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function valueText(value: string | null | undefined) {
  if (value === undefined) return "missing";
  if (value === null) return "none";
  return JSON.stringify(value);
}

/** Expected schemas come from the disposable migration database; actual schemas are only queried. */
export function compareTableShapes(
  expected: TableShape[],
  actual: TableShape[],
  allowedTables: string[] = [],
): string[] {
  const allowed = new Set(allowedTables);
  const expectedByName = new Map(expected.map((table) => [table.name, table]));
  const actualByName = new Map(actual.map((table) => [table.name, table]));
  const differences: string[] = [];
  for (const table of expected) {
    const found = actualByName.get(table.name);
    if (!found) {
      differences.push(`Missing table: ${table.name}`);
      continue;
    }
    if (table.kind !== found.kind)
      differences.push(
        `Table type differs: ${table.name} (expected ${table.kind}, found ${found.kind})`,
      );
    for (const [name, column] of Object.entries(table.columns)) {
      const other = found.columns[name];
      if (!other) {
        differences.push(`Missing column: ${table.name}.${name}`);
        continue;
      }
      const changed = [
        column.type !== other.type && `type expected ${column.type}, found ${other.type}`,
        column.nullable !== other.nullable &&
          `null expected ${column.nullable ? "YES" : "NO"}, found ${other.nullable ? "YES" : "NO"}`,
        column.defaultValue !== other.defaultValue &&
          `default expected ${valueText(column.defaultValue)}, found ${valueText(other.defaultValue)}`,
      ].filter((part): part is string => Boolean(part));
      if (changed.length)
        differences.push(`Column differs: ${table.name}.${name} (${changed.join("; ")})`);
    }
    for (const name of Object.keys(found.columns))
      if (!Object.hasOwn(table.columns, name))
        differences.push(`Extra column: ${table.name}.${name}`);
    for (const [name, index] of Object.entries(table.indexes)) {
      const other = found.indexes[name];
      if (!other) {
        differences.push(`Missing index: ${table.name}.${name}`);
        continue;
      }
      if (index.unique !== other.unique || index.columns.join("\0") !== other.columns.join("\0"))
        differences.push(`Index differs: ${table.name}.${name}`);
    }
    for (const name of Object.keys(found.indexes))
      if (!Object.hasOwn(table.indexes, name))
        differences.push(`Extra index: ${table.name}.${name}`);
  }
  for (const table of actual)
    if (!expectedByName.has(table.name) && !allowed.has(table.name))
      differences.push(`Extra table: ${table.name}`);
  return differences;
}

const quoteIdentifier = (value: string) => `\`${value.replaceAll("`", "``")}\``;

function temporaryDatabaseName(appDatabase: string) {
  const suffix = `_cx_compare_${randomBytes(5).toString("hex")}_test`;
  const base = appDatabase.replace(/[^a-zA-Z0-9_$]/gu, "_").slice(0, 64 - suffix.length);
  return `${base}${suffix}`;
}

function testDatabasePattern() {
  return "(_cx_compare_[0-9a-f]{10}|_[0-9a-f]{10})_test$";
}

export async function listLeftoverTestDatabases(env: Env): Promise<string[]> {
  const admin = await createConnection({
    host: env.DB_HOST,
    port: env.DB_PORT,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
  });
  try {
    const [rows] = await admin.query<LeftoverRow[]>(
      "SELECT SCHEMA_NAME AS name FROM information_schema.SCHEMATA WHERE SCHEMA_NAME REGEXP ? ORDER BY SCHEMA_NAME",
      [testDatabasePattern()],
    );
    return rows.map((row) => row.name);
  } finally {
    await admin.end();
  }
}

export async function compareDatabaseToMigrations(
  env: Env,
  migrations: Record<string, Migration>,
  allowedTables: string[] = [],
  migrationPlan: CompareMigrationPlan = [],
): Promise<string[]> {
  const temporaryName = temporaryDatabaseName(env.DB_NAME);
  const admin = await createConnection({
    host: env.DB_HOST,
    port: env.DB_PORT,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
  });
  let ownsTemporaryDatabase = false;
  let appDb: Database | undefined;
  let temporaryDb: Database | undefined;
  try {
    const [appSchemas] = await admin.query<LeftoverRow[]>(
      "SELECT SCHEMA_NAME AS name FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?",
      [env.DB_NAME],
    );
    if (!appSchemas.length)
      throw new Error(
        `App database ${env.DB_NAME} does not exist; compare leaves app databases unchanged.`,
      );
    await admin.query(
      `CREATE DATABASE ${quoteIdentifier(temporaryName)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    );
    ownsTemporaryDatabase = true;
    const currentDb = createDatabase(env);
    const schemaDb = createDatabase({ ...env, DB_NAME: temporaryName });
    appDb = currentDb;
    temporaryDb = schemaDb;
    await schemaDb.schema
      .createTable("cx_migrations")
      .ifNotExists()
      .addColumn("name", "varchar(190)", (column) => column.primaryKey())
      .addColumn("batch", "integer", (column) => column.notNull().defaultTo(1))
      .addColumn("checksum", "varchar(66)")
      .addColumn("ran_as_draft", "boolean", (column) => column.notNull().defaultTo(false))
      .addColumn("ran_at", "timestamp", (column) =>
        column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
      )
      .execute();
    const schemaMigrations = new Map(
      Object.entries(migrations)
        .filter(([name]) => !/^9\d{2}_seed_/u.test(name))
        .sort(([left], [right]) => left.localeCompare(right)),
    );
    const applied = new Set<string>();
    const apply = async (name: string) => {
      const migration = schemaMigrations.get(name);
      if (!migration || applied.has(name)) return;
      await (typeof migration === "function" ? migration : migration.up)(schemaDb);
      applied.add(name);
    };
    for (const name of schemaMigrations.keys()) if (/^0\d{2}_cx_/u.test(name)) await apply(name);
    for (const level of migrationPlan)
      await Promise.all(
        level.map(async (chain) => {
          for (const prefix of chain) {
            const names = [...schemaMigrations.keys()].filter(
              (name) => name === prefix || name.startsWith(`${prefix}_`),
            );
            for (const name of names) await apply(name);
          }
        }),
      );
    for (const name of schemaMigrations.keys()) await apply(name);
    const [expected, actual] = await Promise.all([
      readTableShapes(schemaDb),
      readTableShapes(currentDb),
    ]);
    return compareTableShapes(expected, actual, allowedTables);
  } finally {
    try {
      await Promise.all([appDb?.destroy(), temporaryDb?.destroy()]);
    } finally {
      try {
        if (ownsTemporaryDatabase)
          await admin.query(`DROP DATABASE ${quoteIdentifier(temporaryName)}`);
      } finally {
        await admin.end();
      }
    }
  }
}
