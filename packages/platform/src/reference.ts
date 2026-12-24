import { type MigrationDb, physicalTable, type ReferenceDataSet, uid } from "@codexsun/framework";

/** Idempotently applies versioned reference rows; existing user-edited rows are left unchanged. */
export async function applyReferenceData(
  db: MigrationDb,
  sets: ReferenceDataSet[],
): Promise<string[]> {
  const applied: string[] = [];
  for (const set of sets) {
    if (!/^[a-z][a-z0-9_-]{0,63}$/i.test(set.name) || !/^[a-z][a-z0-9_]{0,63}$/i.test(set.key))
      throw new Error(`Invalid reference data name or key: ${set.name}`);
    if (
      set.lines &&
      (!/^[a-z][a-z0-9_]{0,63}$/i.test(set.lines.table) ||
        !/^[a-z][a-z0-9_]{0,63}$/i.test(set.lines.key))
    )
      throw new Error(`Invalid reference data lines: ${set.name}`);
    const ledgerName = `reference_${set.name}_${set.version}`;
    const apply = async (trx: MigrationDb) => {
      const exists = await trx
        .selectFrom("cx_migrations")
        .select("name")
        .where("name", "=", ledgerName)
        .executeTakeFirst();
      if (exists) {
        // A module rollback drops the table and its migration row but not this ledger row, so after migrating again
        // the table is empty while the ledger says "applied". Apply again only when none of the set's rows are there.
        const keys = set.rows
          .map((row) => row[set.key])
          .filter((value) => value !== undefined && value !== null);
        const present = keys.length
          ? await trx
              .selectFrom(physicalTable(set.table))
              .select(set.key)
              .where(set.key, "in", keys as never[])
              .limit(1)
              .executeTakeFirst()
          : true;
        if (present) return false;
        await trx.deleteFrom("cx_migrations").where("name", "=", ledgerName).execute();
      }
      for (const source of set.rows) {
        const { managed, ...row } = source;
        const lines = set.lines ? row[set.lines.key] : undefined;
        if (set.lines) {
          delete row[set.lines.key];
          if (lines !== undefined && !Array.isArray(lines))
            throw new Error(`Invalid reference lines: ${set.name}`);
        }
        const keyValue = row[set.key];
        if (keyValue === undefined || keyValue === null)
          throw new Error(`Reference row missing stable key ${set.key}: ${set.name}`);
        const update = managed
          ? Object.fromEntries(
              Object.entries(row).filter(([key]) => key !== set.key && key !== "uuid"),
            )
          : {};
        let insert = trx.insertInto(physicalTable(set.table)).values({ uuid: uid(), ...row });
        if (!set.lines && managed && Object.keys(update).length)
          insert = insert.onDuplicateKeyUpdate(update);
        else insert = insert.ignore();
        const result = await insert.executeTakeFirstOrThrow();
        if (set.lines && result.numInsertedOrUpdatedRows && Array.isArray(lines) && lines.length) {
          const parent = await trx
            .selectFrom(physicalTable(set.table))
            .select("id")
            .where(set.key, "=", keyValue)
            .executeTakeFirstOrThrow();
          for (const [position, line] of lines.entries()) {
            if (!line || typeof line !== "object" || Array.isArray(line))
              throw new Error(`Invalid reference line: ${set.name}`);
            await trx
              .insertInto(physicalTable(set.lines.table))
              .values({ uuid: uid(), ...line, [set.lines.field]: parent.id, position })
              .execute();
          }
        }
      }
      await trx.insertInto("cx_migrations").values({ name: ledgerName, batch: 0 }).execute();
      return true;
    };
    const changed = db.isTransaction ? await apply(db) : await db.transaction().execute(apply);
    if (changed) applied.push(ledgerName);
  }
  return applied;
}
