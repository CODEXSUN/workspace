import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { test } from "node:test";
import { createConnection } from "mysql2/promise";
import { loadEnv } from "../env.ts";
import { startServer } from "../server.ts";
import { createDatabase, sql } from "./connection.ts";
import { acceptMigration, freshDatabase, migrationStatus, rollbackMigrations, runMigrations, type Migration } from "./migrations.ts";

// Opt in with a worktree .env. Only a newly created, uniquely named test database is dropped.
test("migration ledger detects edits, supports review and preserves rollback/fresh", { skip: process.env.MIGRATION_TEST_DB !== "1" }, async () => {
  const env = loadEnv();
  assert.match(env.DB_NAME, /_wt_.*_dev$/u, "Use a worktree database configuration");
  const name = `${env.DB_NAME.slice(0, 45)}_${randomBytes(5).toString("hex")}_test`;
  const admin = await createConnection({ host: env.DB_HOST, port: env.DB_PORT, user: env.DB_USER, password: env.DB_PASSWORD });
  await admin.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4`);
  const db = createDatabase({ ...env, DB_NAME: name });
  try {
    await sql`CREATE TABLE cx_migrations (name varchar(190) PRIMARY KEY, ran_at timestamp DEFAULT CURRENT_TIMESTAMP)`.execute(db);
    await sql`INSERT INTO cx_migrations (name) VALUES ('000_old')`.execute(db);
    const old: Migration = async () => {};
    const unfinished: Migration = {
      up: async trx => { await trx.schema.createTable("example").addColumn("id", "integer").execute(); },
      down: async trx => { await trx.schema.dropTable("example").execute(); },
    };
    const finished: Migration = {
      up: async trx => { await trx.schema.createTable("example").addColumn("id", "integer").addColumn("label", "varchar(20)").execute(); },
      down: async trx => { await trx.schema.dropTable("example").execute(); },
    };
    const socket = createServer();
    await new Promise<void>(resolve => socket.listen(0, "127.0.0.1", resolve));
    const address = socket.address();
    assert.ok(address && typeof address !== "string");
    const port = address.port;
    await new Promise<void>(resolve => socket.close(() => resolve()));
    const previous = { DB_NAME: process.env.DB_NAME, NODE_ENV: process.env.NODE_ENV, PORT: process.env.PORT };
    const root = new URL("../../", import.meta.url);
    try {
      Object.assign(process.env, { DB_NAME: name, NODE_ENV: "development", PORT: String(port) });
      const server = await startServer({ root, migrations: { "000_old": old, "001_example": unfinished } });
      await server.app.close();
    } finally {
      process.removeAllListeners("SIGINT");
      process.removeAllListeners("SIGTERM");
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    assert.deepEqual((await migrationStatus(db, { "000_old": old, "001_example": unfinished })).map(r => r.state), ["unknown", "ran"]);
    let pendingRan = false;
    const pending: Migration = { up: async () => { pendingRan = true; }, down: async () => {} };
    const changed = { "000_old": old, "001_example": finished, "002_pending": pending };
    const previousName = process.env.DB_NAME, previousMode = process.env.NODE_ENV;
    try {
      Object.assign(process.env, { DB_NAME: name, NODE_ENV: "development" });
      await assert.rejects(startServer({ root, migrations: changed }), /001_example.*Write a new migration/u);
    } finally {
      if (previousName === undefined) delete process.env.DB_NAME; else process.env.DB_NAME = previousName;
      if (previousMode === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousMode;
    }
    await assert.rejects(runMigrations(db, changed), /001_example.*Write a new migration/u);
    assert.equal(pendingRan, false);
    assert.equal((await migrationStatus(db, changed))[1]?.state, "changed after it ran");
    await assert.rejects(acceptMigration(db, changed, "002_pending"), /never run/u);
    await assert.rejects(acceptMigration(db, changed, "001_example", true), /production/u);
    await acceptMigration(db, changed, "000_old");
    assert.equal((await migrationStatus(db, changed))[0]?.state, "ran");
    // Production logs the change and continues with pending migrations.
    await runMigrations(db, changed, { production: true });
    assert.equal(pendingRan, true);
    await acceptMigration(db, changed, "001_example");
    assert.equal((await migrationStatus(db, changed))[1]?.state, "ran");
    await rollbackMigrations(db, changed, { step: 1 });
    assert.equal((await migrationStatus(db, changed))[2]?.state, "pending");
    await freshDatabase(db, changed);
    assert.ok((await migrationStatus(db, changed)).every(r => r.state === "ran"));
    await rollbackMigrations(db, changed, { step: 1 });
    await runMigrations(db, changed);
    assert.ok((await migrationStatus(db, changed)).every(r => r.state === "ran"));
  } finally {
    await db.destroy();
    await admin.query(`DROP DATABASE \`${name}\``);
    await admin.end();
  }
});
