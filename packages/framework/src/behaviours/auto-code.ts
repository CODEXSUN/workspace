import type { IBehaviour } from "../contracts/index.ts";
import type { MigrationDb } from "../database/connection.ts";
import { sql } from "../database/connection.ts";

/** A transaction-locked, never-reused human code sequence shared by every module using a prefix. */
export function autoCode(field: string, prefix: string, yearly = false, pattern?: string, start = 1): IBehaviour {
  return {
    name: `autoCode(${field},${prefix}${yearly ? ",yearly" : ""})`,
    async beforeInsert(values, _actor, db) {
      const code = await nextCode(db, prefix, yearly, new Date().getFullYear(), start, pattern);
      return { ...values, [field]: code };
    },
    async beforeUpdate(values) {
      const { [field]: _ignored, ...rest } = values;
      return rest;
    },
  };
}

export function formatCode(prefix: string, value: number, year?: number, pattern?: string): string {
  if (pattern)
    return pattern.replaceAll("{prefix}", prefix).replaceAll("{yyyy}", String(year ?? new Date().getFullYear()))
      .replaceAll("{yy}", String(year ?? new Date().getFullYear()).slice(-2)).replaceAll("{n}", String(value));
  const number = String(value).padStart(4, "0");
  return year === undefined ? `${prefix}-${number}` : `${prefix}-${year}-${number}`;
}

export async function nextCode(db: MigrationDb, prefix: string, yearly = false, year = new Date().getFullYear(), start = 1, pattern?: string): Promise<string> {
  const actualYear = yearly ? year : 0;
  await db.insertInto("cx_sequences").values({ key: prefix, year: actualYear, last_value: 0 })
    .onDuplicateKeyUpdate({ last_value: sql`last_value` }).execute();
  const sequence = await db.selectFrom("cx_sequences").select("last_value")
    .where("key", "=", prefix).where("year", "=", actualYear).forUpdate().executeTakeFirstOrThrow();
  const next = Math.max(Number(sequence.last_value) + 1, start);
  await db.updateTable("cx_sequences").set({ last_value: next })
    .where("key", "=", prefix).where("year", "=", actualYear).execute();
  return formatCode(prefix, next, yearly ? actualYear : undefined, pattern);
}
