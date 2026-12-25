import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { createConnection } from "mysql2/promise";
import { loadEnv } from "../env.ts";
import { startServer } from "../server.ts";
import { runDatabaseCommand } from "./commands.ts";
import { createDatabase, sql } from "./connection.ts";
import { migrationChecksum } from "./migration-checksum.ts";
import {
  acceptMigration,
  freshDatabase,
  type Migration,
  migrationStatus,
  rollbackMigrations,
  runMigrations,
} from "./migrations.ts";

// Opt in with a worktree .env. Only a newly created, uniquely named test database is dropped.
test("migration ledger detects edits, supports review and preserves rollback/fresh", {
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
  await admin.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4`);
  const db = createDatabase({ ...env, DB_NAME: name });
  const sourceFile = join(tmpdir(), `${name}-migration.ts`);
  try {
    await sql`CREATE TABLE cx_migrations (name varchar(190) PRIMARY KEY, ran_at timestamp DEFAULT CURRENT_TIMESTAMP)`.execute(
      db,
    );
    await sql`INSERT INTO cx_migrations (name) VALUES ('000_old')`.execute(db);
    const old: Migration = { source: import.meta.url, up: async () => {} };
    writeFileSync(
      sourceFile,
      'const columns = ["id"]; export const exampleMigration = { source: import.meta.url + "#exampleMigration", up: async db => db.create(columns) }; export const sampleSeed = { source: import.meta.url + "#sampleSeed", up: async () => {} }; export const pendingMigration = { source: import.meta.url + "#pendingMigration", up: async () => {} };\n',
    );
    const unfinished: Migration = {
      source: `${pathToFileURL(sourceFile).href}#exampleMigration`,
      up: async (trx) => {
        await trx.schema.createTable("example").addColumn("id", "integer").execute();
      },
      down: async (trx) => {
        await trx.schema.dropTable("example").execute();
      },
    };
    const seed: Migration = {
      source: `${pathToFileURL(sourceFile).href}#sampleSeed`,
      up: async () => {},
      down: async () => {},
    };
    const finished: Migration = {
      source: `${pathToFileURL(sourceFile).href}#exampleMigration`,
      up: async (trx) => {
        await trx.schema
          .createTable("example")
          .addColumn("id", "integer")
          .addColumn("label", "varchar(20)")
          .execute();
      },
      down: async (trx) => {
        await trx.schema.dropTable("example").execute();
      },
    };
    const missingSource = join(tmpdir(), `${name}-not-readable.ts`);
    const unwatchedRan = { value: false };
    const unwatched: Migration = {
      source: pathToFileURL(missingSource).href,
      up: async () => {
        unwatchedRan.value = true;
      },
      down: async () => {},
    };
    const socket = createServer();
    await new Promise<void>((resolve) => socket.listen(0, "127.0.0.1", resolve));
    const address = socket.address();
    assert.ok(address && typeof address !== "string");
    const port = address.port;
    await new Promise<void>((resolve) => socket.close(() => resolve()));
    const previous = {
      DB_NAME: process.env.DB_NAME,
      NODE_ENV: process.env.NODE_ENV,
      PORT: process.env.PORT,
    };
    const root = new URL("../../", import.meta.url);
    try {
      Object.assign(process.env, { DB_NAME: name, NODE_ENV: "development", PORT: String(port) });
      const server = await startServer({
        root,
        migrations: { "000_old": old, "001_example": unfinished, "902_seed_sample": seed },
      });
      await server.app.close();
      writeFileSync(
        sourceFile,
        'const columns = ["id", "label"]; export const exampleMigration = { source: import.meta.url + "#exampleMigration", up: async db => db.create(columns) }; export const sampleSeed = { source: import.meta.url + "#sampleSeed", up: async () => { console.log("new sample"); } }; export const pendingMigration = { source: import.meta.url + "#pendingMigration", up: async () => {} };\n',
      );
      const missingSourceServer = await startServer({
        root,
        migrations: { "000_old": old, "003_unwatched": unwatched },
      });
      await missingSourceServer.app.close();
    } finally {
      process.removeAllListeners("SIGINT");
      process.removeAllListeners("SIGTERM");
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    assert.equal(
      unwatchedRan.value,
      true,
      "startup continues when a migration source is unreadable",
    );
    await sql`UPDATE cx_migrations SET checksum = ${`2:${"0".repeat(64)}`} WHERE name = '000_old'`.execute(
      db,
    );
    assert.deepEqual(
      (
        await migrationStatus(db, {
          "000_old": old,
          "001_example": unfinished,
          "902_seed_sample": seed,
        })
      ).map((r) => r.state),
      ["unknown", "changed after it ran", "unknown", "changed after it ran"],
    );
    let pendingRan = false;
    const pending: Migration = {
      source: `${pathToFileURL(sourceFile).href}#pendingMigration`,
      up: async () => {
        pendingRan = true;
      },
      down: async () => {},
    };
    const changed = {
      "000_old": old,
      "001_example": finished,
      "002_pending": pending,
      "003_unwatched": unwatched,
      "902_seed_sample": seed,
    };
    const previousName = process.env.DB_NAME,
      previousMode = process.env.NODE_ENV;
    try {
      Object.assign(process.env, { DB_NAME: name, NODE_ENV: "development" });
      await assert.rejects(
        startServer({ root, migrations: changed }),
        /001_example.*Write a new migration/u,
      );
    } finally {
      if (previousName === undefined) delete process.env.DB_NAME;
      else process.env.DB_NAME = previousName;
      if (previousMode === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousMode;
    }
    await assert.rejects(runMigrations(db, changed), /001_example.*Write a new migration/u);
    assert.equal(pendingRan, false);
    assert.equal((await migrationStatus(db, changed))[1]?.state, "changed after it ran");
    await assert.rejects(acceptMigration(db, changed, "002_pending"), /never run/u);
    await assert.rejects(acceptMigration(db, changed, "001_example", true), /production/u);
    await assert.rejects(acceptMigration(db, changed, "000_old"), /no readable source/u);
    // Production logs the change and continues with pending migrations.
    const warnings: string[] = [];
    const previousWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.join(" "));
    };
    try {
      await runMigrations(db, changed, { production: true });
    } finally {
      console.warn = previousWarn;
    }
    assert.deepEqual(warnings, [
      "Seeds changed after they ran: 902_seed_sample. Review the changed sample data.",
    ]);
    assert.equal(pendingRan, true);
    assert.equal(unwatchedRan.value, true);
    assert.equal((await migrationStatus(db, changed))[3]?.state, "unknown");
    assert.equal((await migrationStatus(db, changed))[3]?.watched, false);
    assert.equal((await migrationStatus(db, changed))[4]?.state, "changed after it ran");
    await assert.rejects(acceptMigration(db, changed, "003_unwatched"), /no readable source/u);
    await acceptMigration(db, changed, "001_example");
    assert.equal((await migrationStatus(db, changed))[1]?.state, "ran");
    await rollbackMigrations(db, changed, { step: 2 });
    assert.equal((await migrationStatus(db, changed))[2]?.state, "pending");
    assert.equal((await migrationStatus(db, changed))[4]?.state, "changed after it ran");
    await freshDatabase(db, changed);
    assert.deepEqual(
      (await migrationStatus(db, changed)).map((r) => r.state),
      ["unknown", "ran", "ran", "unknown", "ran"],
    );
    await rollbackMigrations(db, changed, { step: 1 });
    await runMigrations(db, changed);
    assert.deepEqual(
      (await migrationStatus(db, changed)).map((r) => r.state),
      ["unknown", "ran", "ran", "unknown", "ran"],
    );
  } finally {
    await db.destroy();
    await admin.query(`DROP DATABASE \`${name}\``);
    await admin.end();
    rmSync(sourceFile, { force: true });
  }
});

test("drafts wait at startup barriers and run only on an explicit development migrate", {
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
  await admin.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4`);
  const db = createDatabase({ ...env, DB_NAME: name });
  const sourcePath = join(tmpdir(), `${name}-drafts.ts`);
  const source = pathToFileURL(sourcePath).href;
  const previous = {
    DB_NAME: process.env.DB_NAME,
    NODE_ENV: process.env.NODE_ENV,
    PORT: process.env.PORT,
    argv: [...process.argv],
    exitCode: process.exitCode,
  };
  let beforeRuns = 0,
    draftRuns = 0,
    afterRuns = 0,
    seedRuns = 0,
    productionDraftRuns = 0,
    productionAfterRuns = 0;
  const before: Migration = {
    source: `${source}#beforeMigration`,
    up: async () => {
      beforeRuns += 1;
    },
    down: async () => {},
  };
  const draft: Migration = {
    source: `${source}#draftMigration`,
    draft: true,
    up: async () => {
      draftRuns += 1;
    },
    down: async () => {},
  };
  const after: Migration = {
    source: `${source}#afterMigration`,
    up: async () => {
      afterRuns += 1;
    },
    down: async () => {},
  };
  const dependentSeed: Migration = {
    source: `${source}#dependentSeed`,
    up: async () => {
      seedRuns += 1;
    },
    down: async () => {},
  };
  const migrations: Record<string, Migration> = {
    "020_before": before,
    "021_draft": draft,
    "022_after": after,
    "923_seed_requires_table": dependentSeed,
  };
  const root = new URL("../../", import.meta.url);
  const fileText = (draftMarker: boolean, changed = false) =>
    `export const beforeMigration = { source: import.meta.url + "#beforeMigration", up: async () => {} };\nexport const draftMigration = { ${draftMarker ? "draft: true, " : ""}source: import.meta.url + "#draftMigration", up: async () => { ${changed ? 'throw new Error("edited draft");' : ""} } };\nexport const afterMigration = { source: import.meta.url + "#afterMigration", up: async () => {} };\nexport const dependentSeed = { source: import.meta.url + "#dependentSeed", up: async () => {} };\n`;
  async function explicitMigrate(map: Record<string, Migration>) {
    process.argv.splice(0, process.argv.length, process.execPath, "api/src/db.ts", "migrate");
    await runDatabaseCommand({ root, migrations: map });
  }
  async function openAndClose(map: Record<string, Migration>) {
    const server = await startServer({ root, migrations: map });
    await server.app.close();
  }
  try {
    writeFileSync(sourcePath, fileText(true));
    await sql`
      CREATE TABLE cx_migrations (
        name varchar(190) PRIMARY KEY,
        batch integer NOT NULL DEFAULT 1,
        checksum varchar(66),
        ran_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `.execute(db);
    const priorChecksum = migrationChecksum(before, "020_before");
    assert.ok(priorChecksum);
    await sql`
      INSERT INTO cx_migrations (name, batch, checksum)
      VALUES ('020_before', 1, ${priorChecksum})
    `.execute(db);
    const socket = createServer();
    await new Promise<void>((resolve) => socket.listen(0, "127.0.0.1", resolve));
    const address = socket.address();
    assert.ok(address && typeof address !== "string");
    const port = address.port;
    await new Promise<void>((resolve) => socket.close(() => resolve()));
    Object.assign(process.env, {
      DB_NAME: name,
      NODE_ENV: "development",
      PORT: String(port),
    });
    const warnings: string[] = [];
    const previousWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.join(" "));
    };
    try {
      await openAndClose(migrations);
      await openAndClose(migrations); // same effect as a --watch restart
    } finally {
      console.warn = previousWarn;
    }
    assert.deepEqual(warnings, [
      "1 draft migration waiting: 021_draft. Finish it, remove draft, or run pnpm cx migrate <app>",
      "1 draft migration waiting: 021_draft. Finish it, remove draft, or run pnpm cx migrate <app>",
    ]);
    assert.equal(beforeRuns, 0, "the T215 ledger row is preserved when its new flag is added");
    assert.equal(draftRuns, 0);
    assert.equal(afterRuns, 0, "migrations behind a draft wait too");
    assert.equal(seedRuns, 0, "a seed behind a draft does not crash startup");
    let rows = await migrationStatus(db, migrations);
    assert.equal(rows.find((row) => row.name === "021_draft")?.state, "draft");
    assert.equal(rows.find((row) => row.name === "022_after")?.state, "pending");

    const freshWarnings: string[] = [];
    console.warn = (...args: unknown[]) => {
      freshWarnings.push(args.join(" "));
    };
    try {
      await freshDatabase(db, migrations);
    } finally {
      console.warn = previousWarn;
    }
    assert.deepEqual(freshWarnings, [
      "1 draft migration waiting: 021_draft. Finish it, remove draft, or run pnpm cx migrate <app>",
    ]);
    assert.equal(beforeRuns, 1);
    assert.equal(draftRuns, 0, "fresh leaves drafts for the explicit migrate command");
    assert.equal(afterRuns, 0);
    assert.equal(seedRuns, 0);

    await explicitMigrate(migrations);
    assert.equal(draftRuns, 1);
    assert.equal(afterRuns, 1);
    assert.equal(seedRuns, 1);
    rows = await migrationStatus(db, migrations);
    assert.equal(rows.find((row) => row.name === "021_draft")?.state, "ran as draft");

    await rollbackMigrations(db, migrations, { step: 3 });
    rows = await migrationStatus(db, migrations);
    assert.equal(rows.find((row) => row.name === "021_draft")?.state, "draft");
    assert.equal(rows.find((row) => row.name === "022_after")?.state, "pending");

    await explicitMigrate(migrations);
    const finishedDraft: Migration = {
      source: draft.source,
      up: draft.up,
      down: draft.down,
    };
    const finishedMigrations = { ...migrations, "021_draft": finishedDraft };
    writeFileSync(sourcePath, fileText(false));
    await openAndClose(finishedMigrations);
    rows = await migrationStatus(db, finishedMigrations);
    assert.equal(rows.find((row) => row.name === "021_draft")?.state, "ran as draft");
    assert.equal(draftRuns, 2, "removing the draft marker does not rerun it");

    writeFileSync(sourcePath, fileText(false, true));
    await assert.rejects(
      openAndClose(finishedMigrations),
      /draft changed.*roll it back.*pnpm cx migrate <app>/u,
    );
    await rollbackMigrations(db, finishedMigrations, { step: 3 });
    assert.equal(
      (await migrationStatus(db, finishedMigrations)).find((row) => row.name === "021_draft")
        ?.state,
      "pending",
    );

    const productionDraft: Migration = {
      source: `${source}#productionDraft`,
      draft: true,
      up: async () => {
        productionDraftRuns += 1;
      },
      down: async () => {},
    };
    const productionAfter: Migration = {
      source: `${source}#productionAfter`,
      up: async () => {
        productionAfterRuns += 1;
      },
      down: async () => {},
    };
    writeFileSync(
      sourcePath,
      `${fileText(false)}export const productionDraft = { draft: true, source: import.meta.url + "#productionDraft", up: async () => {} };\nexport const productionAfter = { source: import.meta.url + "#productionAfter", up: async () => {} };\n`,
    );
    const productionMigrations = {
      "030_production_draft": productionDraft,
      "031_production_after": productionAfter,
    };
    const productionErrors: string[] = [];
    const previousError = console.error;
    console.error = (...args: unknown[]) => {
      productionErrors.push(args.join(" "));
    };
    try {
      process.env.NODE_ENV = "production";
      await explicitMigrate(productionMigrations);
    } finally {
      console.error = previousError;
    }
    assert.equal(productionDraftRuns, 0, "production migrate never executes a draft");
    assert.equal(productionAfterRuns, 1, "production reports the draft and continues");
    assert.deepEqual(productionErrors, [
      "Draft migrations are not run in production: 030_production_draft.",
    ]);
    rows = await migrationStatus(db, productionMigrations);
    assert.equal(rows.find((row) => row.name === "030_production_draft")?.state, "draft");
    assert.equal(rows.find((row) => row.name === "031_production_after")?.state, "ran");
  } finally {
    process.removeAllListeners("SIGINT");
    process.removeAllListeners("SIGTERM");
    for (const key of ["DB_NAME", "NODE_ENV", "PORT"] as const) {
      const value = previous[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    process.argv.splice(0, process.argv.length, ...previous.argv);
    process.exitCode = previous.exitCode;
    await db.destroy();
    await admin.query(`DROP DATABASE \`${name}\``);
    await admin.end();
    rmSync(sourcePath, { force: true });
  }
});
