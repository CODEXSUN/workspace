import { physicalTable, type Database, type ReferenceDataSet, uid } from "@codexsun/framework";

/** Idempotently applies versioned reference rows; existing user-edited rows are left unchanged. */
export async function applyReferenceData(db: Database, sets: ReferenceDataSet[]): Promise<string[]> {
  const applied: string[] = [];
  for (const set of sets) {
    if (!/^[a-z][a-z0-9_-]{0,63}$/i.test(set.name) || !/^[a-z][a-z0-9_]{0,63}$/i.test(set.key))
      throw new Error(`Invalid reference data name or key: ${set.name}`);
    const ledgerName = `reference_${set.name}_${set.version}`;
    const exists = await db
      .selectFrom("cx_migrations")
      .select("name")
      .where("name", "=", ledgerName)
      .executeTakeFirst();
    if (exists) {
      // A module rollback drops the table and its migration row but not this ledger row, so after migrating again
      // the table is empty while the ledger says "applied". Apply again only when none of the set's rows are there.
      const keys = set.rows.map((row) => row[set.key]).filter((value) => value !== undefined && value !== null);
      const present = keys.length
        ? await db
            .selectFrom(physicalTable(set.table))
            .select(set.key)
            .where(set.key, "in", keys as never[])
            .limit(1)
            .executeTakeFirst()
        : true;
      if (present) continue;
      await db.deleteFrom("cx_migrations").where("name", "=", ledgerName).execute();
    }
    for (const source of set.rows) {
      const { managed, ...row } = source;
      const keyValue = row[set.key];
      if (keyValue === undefined || keyValue === null)
        throw new Error(`Reference row missing stable key ${set.key}: ${set.name}`);
      const update = managed
        ? Object.fromEntries(Object.entries(row).filter(([key]) => key !== set.key && key !== "uuid"))
        : {};
      let insert = db.insertInto(physicalTable(set.table)).values({ uuid: uid(), ...row });
      if (managed && Object.keys(update).length) insert = insert.onDuplicateKeyUpdate(update);
      else insert = insert.ignore();
      await insert.execute();
    }
    await db.insertInto("cx_migrations").values({ name: ledgerName, batch: 0 }).execute();
    applied.push(ledgerName);
  }
  return applied;
}
