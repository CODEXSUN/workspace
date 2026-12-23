import { Kysely, MysqlDialect, sql, type Transaction } from "kysely";
import { createConnection, createPool } from "mysql2";
import type { Env } from "../env.ts";

export { sql };

export type AnyTables = Record<string, Record<string, unknown>>;
export type Database = Kysely<AnyTables>;
export type MigrationDb = Database | Transaction<AnyTables>;

type DbConfig = Pick<Env, "DB_HOST" | "DB_PORT" | "DB_USER" | "DB_PASSWORD" | "DB_NAME">;

/** Creates the app database if it is missing (dev convenience; production DBs are provisioned by setup.sh). */
export async function ensureDatabase(env: DbConfig): Promise<void> {
  const connection = createConnection({
    host: env.DB_HOST,
    port: env.DB_PORT,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
  }).promise();
  try {
    const name = env.DB_NAME.replace(/`/g, "");
    await connection.query(
      `CREATE DATABASE IF NOT EXISTS \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    );
  } finally {
    await connection.end();
  }
}

export function createDatabase(env: DbConfig & Partial<Pick<Env, "DB_POOL">>): Database {
  const pool = createPool({
    host: env.DB_HOST,
    port: env.DB_PORT,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
    connectTimeout: 8000,
    connectionLimit: env.DB_POOL ?? 10,
    // DATE / DATETIME come back as plain strings ("2026-12-23"), the same as the API and forms use;
    // DECIMAL comes back as a number, as the contracts say (field.number).
    dateStrings: true,
    decimalNumbers: true,
  });
  type Pool = NonNullable<ConstructorParameters<typeof MysqlDialect>[0]["pool"]>;
  return new Kysely<AnyTables>({ dialect: new MysqlDialect({ pool: pool as unknown as Pool }) });
}

/** True when the database answers `SELECT 1`. */
export async function pingDatabase(db: Database): Promise<boolean> {
  try {
    await sql`SELECT 1`.execute(db);
    return true;
  } catch {
    return false;
  }
}
