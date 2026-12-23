import { type Database, type MigrationDb, sql } from "./connection.ts";

export type Migration = (db: MigrationDb) => Promise<void>;

/** Runs migrations in name order (NNN_name), each once, recorded in cx_migrations. */
export async function runMigrations(
  db: Database,
  migrations: Record<string, Migration>,
): Promise<string[]> {
  await db.schema
    .createTable("cx_migrations")
    .ifNotExists()
    .addColumn("name", "varchar(190)", (column) => column.primaryKey())
    .addColumn("ran_at", "timestamp", (column) =>
      column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
    )
    .execute();
  const rows = await db.selectFrom("cx_migrations").select("name").execute();
  const applied = new Set(rows.map((row) => String(row.name)));
  const ran: string[] = [];
  for (const name of Object.keys(migrations).sort()) {
    if (applied.has(name)) continue;
    const migration = migrations[name];
    if (!migration) continue;
    await db.transaction().execute(async (trx) => {
      await migration(trx);
      await trx.insertInto("cx_migrations").values({ name }).execute();
    });
    ran.push(name);
  }
  return ran;
}
