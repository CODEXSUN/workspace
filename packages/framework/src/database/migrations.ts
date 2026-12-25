import { type Database, type MigrationDb, sql } from "./connection.ts";
import { migrationChecksum } from "./migration-checksum.ts";

/** One step of a migration. */
export type MigrationStep = (db: MigrationDb) => Promise<void>;

/**
 * A migration: `up` makes the change, `down` undoes it (Laravel style). A plain function is an `up` with no way
 * back: it runs, but `rollback` refuses to pass it. Never edit a migration after it has run; add a new one.
 */
export type Migration =
  | MigrationStep
  | {
      up: MigrationStep;
      down?: MigrationStep;
      source?: string;
      /** A draft runs only through an explicit development migrate command. */
      draft?: boolean;
    };

/** One line of `migrate:status`. */
export type MigrationState = {
  name: string;
  ran: boolean;
  batch: number | null;
  reversible: boolean;
  known: boolean;
  watched: boolean;
  draft: boolean;
  ranAsDraft: boolean;
  state: "ran" | "pending" | "draft" | "ran as draft" | "changed after it ran" | "unknown";
};

const upOf = (migration: Migration): MigrationStep =>
  typeof migration === "function" ? migration : migration.up;
const downOf = (migration: Migration | undefined): MigrationStep | undefined =>
  migration && typeof migration !== "function" ? migration.down : undefined;
const isDraft = (migration: Migration | undefined) =>
  Boolean(migration && typeof migration !== "function" && migration.draft);

/** cx_migrations: which migration ran, in which batch (one batch per run), and when. */
async function ensureLedger(db: Database): Promise<void> {
  await db.schema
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
  // Ledgers made before batches existed: add the column (everything so far counts as batch 1).
  const ledger = (await db.introspection.getTables()).find(
    (table) => table.name === "cx_migrations",
  );
  if (ledger && !ledger.columns.some((column) => column.name === "batch"))
    await db.schema
      .alterTable("cx_migrations")
      .addColumn("batch", "integer", (column) => column.notNull().defaultTo(1))
      .execute();
  if (ledger && !ledger.columns.some((column) => column.name === "checksum"))
    await db.schema.alterTable("cx_migrations").addColumn("checksum", "varchar(66)").execute();
  if (ledger && !ledger.columns.some((column) => column.name === "ran_as_draft"))
    await db.schema
      .alterTable("cx_migrations")
      .addColumn("ran_as_draft", "boolean", (column) => column.notNull().defaultTo(false))
      .execute();
}

async function ledgerRows(db: Database) {
  const rows = await db
    .selectFrom("cx_migrations")
    .select(["name", "batch", "checksum", "ran_as_draft"])
    .execute();
  return rows.map((row) => ({
    name: String(row.name),
    batch: Number(row.batch),
    checksum: row.checksum == null ? null : String(row.checksum),
    ranAsDraft: Boolean(row.ran_as_draft),
  }));
}

function changedNames(
  rows: Awaited<ReturnType<typeof ledgerRows>>,
  migrations: Record<string, Migration>,
) {
  return rows
    .filter((row) => {
      const current = migrations[row.name]
        ? migrationChecksum(migrations[row.name] as Migration, row.name)
        : undefined;
      return Boolean(row.checksum?.startsWith("3:") && current && row.checksum !== current);
    })
    .map((row) => row.name);
}

const isSeedMigration = (name: string) => /^9\d{2}_seed_/u.test(name);

/** Runs every pending migration in name order (NNN_name), all in one new batch. Returns the names that ran. */
export async function runMigrations(
  db: Database,
  migrations: Record<string, Migration>,
  options: { production?: boolean; allowDrafts?: boolean } = {},
): Promise<string[]> {
  const production = options.production ?? process.env.NODE_ENV === "production";
  const allowDrafts = options.allowDrafts ?? false;
  await ensureLedger(db);
  const rows = await ledgerRows(db);
  const changed = changedNames(rows, migrations);
  const changedSeeds = changed.filter(isSeedMigration);
  if (changedSeeds.length)
    console.warn(
      `Seeds changed after they ran: ${changedSeeds.join(", ")}. Review the changed sample data.`,
    );
  const changedMigrations = changed.filter((name) => !isSeedMigration(name));
  if (changedMigrations.length) {
    const changedDrafts = changedMigrations.filter(
      (name) => rows.find((row) => row.name === name)?.ranAsDraft,
    );
    const draftHelp = changedDrafts.length
      ? ` A migration run as a draft changed: roll it back, then run pnpm cx migrate <app> again (${changedDrafts.join(", ")}).`
      : "";
    const message = `Migrations changed after they ran: ${changedMigrations.join(", ")}. Write a new migration, roll back and migrate again, or check the database and use migrate:accept.${draftHelp}`;
    if (production) console.error(message);
    else throw new Error(message);
  }
  const draftNames = Object.keys(migrations)
    .filter((name) => isDraft(migrations[name]))
    .sort();
  if (draftNames.length && production)
    console.error(`Draft migrations are not run in production: ${draftNames.join(", ")}.`);
  else if (draftNames.length && !allowDrafts) {
    const noun = draftNames.length === 1 ? "draft migration" : "draft migrations";
    const verb =
      draftNames.length === 1
        ? "Finish it, remove draft"
        : "Finish them and remove their draft fields";
    console.warn(
      `${draftNames.length} ${noun} waiting: ${draftNames.join(", ")}. ${verb}, or run pnpm cx migrate <app>`,
    );
  }
  const applied = new Set(rows.map((row) => row.name));
  const batch = Math.max(0, ...rows.map((row) => row.batch)) + 1;
  const ran: string[] = [];
  let behindDraft = false;
  for (const name of Object.keys(migrations).sort()) {
    const migration = migrations[name];
    if (!migration) continue;
    if (isDraft(migration)) {
      if (production || !allowDrafts) {
        if (!production) behindDraft = true;
        continue;
      }
    }
    if (!production && !allowDrafts && behindDraft) continue;
    if (applied.has(name)) continue;
    // Note: MariaDB commits table changes (CREATE/ALTER) at once; the transaction keeps data steps together.
    await db.transaction().execute(async (trx) => {
      await upOf(migration)(trx);
      await trx
        .insertInto("cx_migrations")
        .values({
          name,
          batch,
          checksum: migrationChecksum(migration, name) ?? null,
          ran_as_draft: Boolean(isDraft(migration) && allowDrafts && !production),
        })
        .execute();
    });
    ran.push(name);
  }
  return ran;
}

/** Every migration: known ones (pending or ran) and any the ledger has that the code no longer lists. */
export async function migrationStatus(
  db: Database,
  migrations: Record<string, Migration>,
): Promise<MigrationState[]> {
  await ensureLedger(db);
  const rows = new Map((await ledgerRows(db)).map((row) => [row.name, row]));
  const names = [...new Set([...Object.keys(migrations), ...rows.keys()])].sort();
  return names.map((name) => {
    const row = rows.get(name),
      migration = migrations[name];
    const checksum = row && migration ? migrationChecksum(migration, name) : undefined;
    const state = !row
      ? isDraft(migration)
        ? "draft"
        : "pending"
      : !row.checksum || !row.checksum.startsWith("3:") || !checksum
        ? "unknown"
        : row.checksum === checksum
          ? row.ranAsDraft
            ? "ran as draft"
            : "ran"
          : "changed after it ran";
    return {
      name,
      ran: rows.has(name),
      batch: row?.batch ?? null,
      reversible: Boolean(downOf(migrations[name])),
      known: name in migrations,
      watched: Boolean(checksum),
      draft: isDraft(migration),
      ranAsDraft: row?.ranAsDraft ?? false,
      state,
    };
  });
}

/** Record a reviewed migration's current checksum without executing it. */
export async function acceptMigration(
  db: Database,
  migrations: Record<string, Migration>,
  name: string,
  production = process.env.NODE_ENV === "production",
) {
  if (production) throw new Error("migrate:accept is unavailable in production.");
  if (!name || !Object.hasOwn(migrations, name))
    throw new Error("Give the name of a migration present in code.");
  const checksum = migrationChecksum(migrations[name] as Migration, name);
  if (!checksum)
    throw new Error(`Migration ${name} has no readable source file and cannot be accepted.`);
  await ensureLedger(db);
  const row = await db
    .selectFrom("cx_migrations")
    .select("name")
    .where("name", "=", name)
    .executeTakeFirst();
  if (!row) throw new Error(`Migration ${name} has never run.`);
  await db.updateTable("cx_migrations").set({ checksum }).where("name", "=", name).execute();
}

/**
 * Undoes the last batch, or the last `step` migrations, newest first. Checks first that every one has a `down`;
 * if any has not, nothing is undone. Returns the names that were rolled back.
 */
export async function rollbackMigrations(
  db: Database,
  migrations: Record<string, Migration>,
  options: { step?: number } = {},
): Promise<string[]> {
  await ensureLedger(db);
  const rows = (await ledgerRows(db)).sort(
    (a, b) => b.batch - a.batch || b.name.localeCompare(a.name),
  );
  if (!rows.length) return [];
  const lastBatch = rows[0]?.batch;
  const targets = options.step
    ? rows.slice(0, options.step)
    : rows.filter((row) => row.batch === lastBatch);
  const blocked = targets.filter((row) => !downOf(migrations[row.name])).map((row) => row.name);
  if (blocked.length)
    throw new Error(`Cannot roll back (no down step): ${blocked.join(", ")}. Nothing was undone.`);
  const done: string[] = [];
  for (const { name } of targets) {
    await db.transaction().execute(async (trx) => {
      await (downOf(migrations[name]) as MigrationStep)(trx);
      await trx.deleteFrom("cx_migrations").where("name", "=", name).execute();
    });
    done.push(name);
  }
  return done;
}

/** Development only: drops every table of this database, then runs all migrations again (one batch). */
export async function freshDatabase(
  db: Database,
  migrations: Record<string, Migration>,
): Promise<string[]> {
  const tables = await db.introspection.getTables();
  // One connection for all drops: the foreign-key switch is per connection.
  await db.connection().execute(async (connection) => {
    await sql`SET FOREIGN_KEY_CHECKS = 0`.execute(connection);
    try {
      for (const table of tables)
        await connection.schema.dropTable(table.name).ifExists().execute();
    } finally {
      await sql`SET FOREIGN_KEY_CHECKS = 1`.execute(connection);
    }
  });
  return runMigrations(db, migrations);
}
