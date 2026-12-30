import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { createDatabase, loadEnv, sql, type Database, type Migration } from "@codexsun/framework";
import { loadApprovedChangelogEntries } from "./loader.ts";
import { changelogItemsMigration, changelogVersionsMigration } from "./migrations.ts";

async function runStep(migration: Migration, direction: "up" | "down", db: Database) {
  if (typeof migration === "function") throw new Error("Changelog migrations must be reversible objects");
  const step = migration[direction];
  assert.ok(step, `Changelog migration needs a ${direction} step`);
  await step(db);
}

test("changelog migrations roll back and reapply, and approved entries load once", {
  skip: process.env.CHANGELOG_TEST_DB !== "1",
  timeout: 60_000,
}, async () => {
  const env = loadEnv();
  assert.ok(["127.0.0.1", "localhost", "::1"].includes(env.DB_HOST), "Use a local MariaDB host");
  assert.match(env.DB_NAME, /_wt_.*_dev$/u, "Use the Texlabs worktree database configuration");

  const name = `cx_changelog_${randomBytes(5).toString("hex")}_test`;
  const admin = createDatabase({ ...env, DB_NAME: "mysql" });
  const db = createDatabase({ ...env, DB_NAME: name });
  let created = false;
  try {
    await sql`create database ${sql.id(name)} character set utf8mb4`.execute(admin);
    created = true;

    await runStep(changelogVersionsMigration, "up", db);
    await runStep(changelogItemsMigration, "up", db);
    await runStep(changelogItemsMigration, "down", db);
    await runStep(changelogVersionsMigration, "down", db);
    await runStep(changelogVersionsMigration, "up", db);
    await runStep(changelogItemsMigration, "up", db);

    const entry = {
      version: "9.9.9",
      date: "2026-12-30 10:00 am",
      approved: true,
      databaseUpdate: { needed: false, text: "No database update.", backup: "No backup needed." },
      items: [{ kind: "new" as const, title: "Synthetic test item", text: "Made-up preview copy." }],
    };
    assert.equal(await loadApprovedChangelogEntries(db, [entry]), 1);
    assert.equal(await loadApprovedChangelogEntries(db, [entry]), 0);
    const versions = await sql<{ count: number }>`select count(*) as count from cx_changelog_versions`.execute(db);
    const items = await sql<{ count: number }>`select count(*) as count from cx_changelog_items`.execute(db);
    assert.equal(Number(versions.rows[0]?.count), 1);
    assert.equal(Number(items.rows[0]?.count), 1);
  } finally {
    await db.destroy();
    if (created) await sql`drop database ${sql.id(name)}`.execute(admin);
    await admin.destroy();
  }
});
