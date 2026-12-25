import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadEnv } from "../env.ts";
import {
  type CompareMigrationPlan,
  compareDatabaseToMigrations,
  listLeftoverTestDatabases,
} from "./compare.ts";
import { createDatabase, type Database, ensureDatabase, sql } from "./connection.ts";
import {
  acceptMigration,
  freshDatabase,
  type Migration,
  migrationStatus,
  rollbackMigrations,
  runMigrations,
} from "./migrations.ts";
import { PREFIX_RULE, setTablePrefix } from "./prefix.ts";

const USAGE = `Database commands (run from the app folder, or pnpm cx migrate … <app>):
  migrate                     explicitly run pending migrations, including drafts (one new batch)
  status                      every migration: ran / draft / pending, batch, can roll back
  accept <name>               record a reviewed checksum (development only)
  rollback [--step N]         undo the last batch, or the last N migrations
  fresh                       development only: drop every table, run all again (with sample data)
  prefix <xx|none>            rename this app's tables to a new prefix (tl → tl_orders) and save it in .env
  compare [--list-leftovers]  compare app tables with a temporary database built from migrations (read-only)
Add --force to run rollback, fresh or prefix in production.`;

export type DatabaseCommandOptions = {
  /** The app root folder URL (holds .env): appRoot(import.meta.url). */
  root: URL;
  /** Everything the server runs: platform + app migrations (+ seeds outside production). */
  migrations: Record<string, Migration>;
  reference?: (db: Database) => Promise<string[]>;
};

/** `node api/src/db.ts <command>`: the app's database tools (Laravel style). Exit code 1 on any failure. */
export async function runDatabaseCommand({
  root,
  migrations,
  reference,
}: DatabaseCommandOptions): Promise<void> {
  const [command = "help", ...rest] = process.argv.slice(2);
  const force = rest.includes("--force");
  const env = loadEnv();
  setTablePrefix(env.DB_PREFIX);
  if (
    command === "help" ||
    ![
      "migrate",
      "status",
      "accept",
      "rollback",
      "fresh",
      "prefix",
      "reference",
      "compare",
    ].includes(command)
  ) {
    console.log(USAGE);
    return;
  }
  if (command === "accept" && env.NODE_ENV === "production") {
    console.error("  x migrate:accept is unavailable in production.");
    process.exitCode = 1;
    return;
  }
  if (
    env.NODE_ENV === "production" &&
    ["rollback", "fresh", "prefix"].includes(command) &&
    !force
  ) {
    console.error(
      `  x ${command} changes or deletes data in production (${env.DB_NAME}). Add --force if you are sure.`,
    );
    process.exitCode = 1;
    return;
  }
  if (command === "fresh" && env.NODE_ENV === "production") {
    console.error("  x fresh drops every table; it never runs in production.");
    process.exitCode = 1;
    return;
  }
  if (command === "compare") {
    try {
      if (rest.includes("--list-leftovers")) {
        const names = await listLeftoverTestDatabases(env);
        if (names.length) console.log(names.map((name) => `  ${name}`).join("\n"));
        else console.log("No leftover test databases found.");
        return;
      }
      const allowedTables = rest.flatMap((arg, index) =>
        arg === "--allow-table" && rest[index + 1] ? [rest[index + 1] as string] : [],
      );
      const invalid = allowedTables.find((name) => !/^[A-Za-z0-9_$]+$/u.test(name));
      if (invalid) throw new Error(`Invalid allowed table name: ${invalid}`);
      const planAt = rest.indexOf("--compare-plan");
      const migrationPlan = planAt >= 0 ? JSON.parse(rest[planAt + 1] ?? "null") : [];
      if (
        !Array.isArray(migrationPlan) ||
        migrationPlan.some(
          (level: unknown) =>
            !Array.isArray(level) ||
            level.some(
              (chain: unknown) =>
                !Array.isArray(chain) || chain.some((name: unknown) => typeof name !== "string"),
            ),
        )
      )
        throw new Error("Invalid cx.app.json migration compare plan.");
      const differences = await compareDatabaseToMigrations(
        env,
        migrations,
        allowedTables,
        migrationPlan as CompareMigrationPlan,
      );
      if (differences.length) {
        for (const difference of differences) console.log(`  - ${difference}`);
        console.error(`${differences.length} schema difference(s) found.`);
        process.exitCode = 1;
      } else console.log(`  ok ${env.DB_NAME} matches all migrations.`);
    } catch (error) {
      console.error(`  x ${(error as Error).message}`);
      process.exitCode = 1;
    }
    return;
  }
  await ensureDatabase(env);
  const db = createDatabase(env);
  try {
    if (command === "migrate")
      report(
        "ran",
        await runMigrations(db, migrations, {
          production: env.NODE_ENV === "production",
          allowDrafts: true,
        }),
      );
    if (command === "status") printStatus(await migrationStatus(db, migrations));
    if (command === "accept") {
      await acceptMigration(db, migrations, rest[0] ?? "", false);
      console.log(`  ok accepted ${rest[0]}`);
    }
    if (command === "rollback") {
      const at = rest.indexOf("--step");
      const step = at >= 0 ? Number(rest[at + 1]) : undefined;
      if (step !== undefined && (!Number.isInteger(step) || step < 1))
        throw new Error("--step needs a number, e.g. --step 2");
      report("rolled back", await rollbackMigrations(db, migrations, { step }));
    }
    if (command === "fresh") report("ran (fresh)", await freshDatabase(db, migrations));
    if (command === "prefix") await changePrefix(db, root, env.DB_PREFIX, rest[0]);
    if (command === "reference")
      report("applied reference data", await (reference?.(db) ?? Promise.resolve([])));
  } catch (error) {
    console.error(`  x ${(error as Error).message}`);
    process.exitCode = 1;
  } finally {
    await db.destroy();
  }
}

function report(what: string, names: string[]) {
  console.log(
    names.length
      ? `  ok ${what}:\n${names.map((name) => `     ${name}`).join("\n")}`
      : `  ok nothing to do`,
  );
}

function printStatus(rows: Awaited<ReturnType<typeof migrationStatus>>) {
  for (const row of rows) {
    const state =
      row.state === "ran" ? `ran batch ${row.batch}${row.draft ? " (draft)" : ""}` : row.state;
    const back = row.reversible ? "can roll back" : "no down step ";
    console.log(`  ${state}  ${back}  ${row.name}${row.known ? "" : "  (not in code any more)"}`);
  }
  console.log(`${rows.filter((row) => !row.watched).length} migration(s) not watched.`);
}

/**
 * Renames this app's tables (and their indexes) from the old prefix to the new one, then writes DB_PREFIX in .env.
 * Platform tables (cx_…) are never touched. With no old prefix, every non-platform table is renamed.
 */
async function changePrefix(db: Database, root: URL, from: string, wanted: string | undefined) {
  if (!wanted) throw new Error("Give the new prefix: prefix tl  (or: prefix none)");
  const to = wanted === "none" ? "" : `${wanted.replace(/_$/u, "")}_`;
  setTablePrefix(to); // validates
  if (!PREFIX_RULE.test(to) || to === from) throw new Error(`Prefix is already "${from}".`);
  const tables = (await db.introspection.getTables())
    .map((table) => table.name)
    .filter((name) => !name.startsWith("cx_") && (from ? name.startsWith(from) : true));
  const renamed: string[] = [];
  for (const old of tables) {
    const plain = from ? old.slice(from.length) : old;
    const next = `${to}${plain}`;
    await sql`RENAME TABLE ${sql.id(old)} TO ${sql.id(next)}`.execute(db);
    const indexes = await sql<{ name: string }>`
      SELECT DISTINCT INDEX_NAME AS name FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${next} AND INDEX_NAME LIKE ${`${old}\\_%`}`.execute(
      db,
    );
    for (const { name } of indexes.rows)
      await sql`ALTER TABLE ${sql.id(next)} RENAME INDEX ${sql.id(name)} TO ${sql.id(next + name.slice(old.length))}`.execute(
        db,
      );
    renamed.push(`${old} → ${next}`);
  }
  const envFile = fileURLToPath(new URL(".env", root));
  const text = readFileSync(envFile, "utf8");
  writeFileSync(
    envFile,
    /^DB_PREFIX=.*$/mu.test(text)
      ? text.replace(/^DB_PREFIX=.*$/mu, `DB_PREFIX=${to}`)
      : `${text.trimEnd()}\nDB_PREFIX=${to}\n`,
  );
  report(`prefix "${from}" → "${to}" (saved in .env)`, renamed);
}
