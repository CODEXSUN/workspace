import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { createConnection } from "mysql2/promise";
import { loadEnv } from "../env.ts";
import { compareDatabaseToMigrations, listLeftoverTestDatabases } from "./compare.ts";
import { createDatabase, sql } from "./connection.ts";
import { type Migration, runMigrations } from "./migrations.ts";

test("db compare reads drift, honors allowed tables, and drops only its own temporary database", {
  skip: process.env.MIGRATION_TEST_DB !== "1",
}, async () => {
  const env = loadEnv();
  assert.match(env.DB_NAME, /_wt_.*_dev$/u, "Use a worktree database configuration");
  const name = `${env.DB_NAME.slice(0, 45)}_${randomBytes(5).toString("hex")}_test`;
  const admin = await createConnection({
    host: env.DB_HOST,
    port: env.DB_PORT,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
  });
  let ownsTestDatabase = false;
  let db: ReturnType<typeof createDatabase> | undefined;
  const migrations: Record<string, Migration> = {
    "001_compare_fixture": {
      up: async (trx) => {
        await trx.schema
          .createTable("compare_fixture")
          .addColumn("id", "integer", (column) => column.primaryKey())
          .addColumn("label", "varchar(20)", (column) => column.notNull())
          .addColumn("note", "varchar(30)")
          .execute();
        await trx.schema
          .createIndex("uq_compare_fixture_label")
          .on("compare_fixture")
          .column("label")
          .unique()
          .execute();
      },
    },
  };
  const testEnv = { ...env, DB_NAME: name };
  try {
    await admin.query(
      `CREATE DATABASE \`${name.replaceAll("`", "``")}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    );
    ownsTestDatabase = true;
    db = createDatabase(testEnv);
    await runMigrations(db, migrations, { production: false, allowDrafts: true });
    await sql`ALTER TABLE compare_fixture DROP COLUMN note, MODIFY COLUMN label VARCHAR(80) NULL, DROP INDEX uq_compare_fixture_label`.execute(
      db,
    );
    await sql`CREATE TABLE compare_allowed (id integer PRIMARY KEY)`.execute(db);
    const before = await listLeftoverTestDatabases(env);
    const differences = await compareDatabaseToMigrations(testEnv, migrations);
    assert.deepEqual(differences, [
      "Column differs: compare_fixture.label (type expected varchar(20), found varchar(80); null expected NO, found YES)",
      "Missing column: compare_fixture.note",
      "Missing index: compare_fixture.uq_compare_fixture_label",
      "Extra table: compare_allowed",
    ]);
    assert.deepEqual(
      await compareDatabaseToMigrations(testEnv, migrations, ["compare_allowed"]),
      differences.slice(0, 3),
    );
    assert.deepEqual(await listLeftoverTestDatabases(env), before);
  } finally {
    await db?.destroy();
    if (ownsTestDatabase) await admin.query(`DROP DATABASE \`${name.replaceAll("`", "``")}\``);
    await admin.end();
  }
});
