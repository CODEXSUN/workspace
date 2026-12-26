import type { ActivityEntry } from "@codexsun/contracts";
import { type IActivityLog, type MigrationDb, uid } from "@codexsun/framework";

type Row = Record<string, unknown>;

/** Fields that change on every save; they are not "changes" a person made. */
const NOISE = new Set(["updated_at", "updated_by", "created_at", "created_by"]);

/** { field: [before, after] } for every field that differs. */
function diff(before: Row | null, after: Row | null): Record<string, [unknown, unknown]> {
  const changes: Record<string, [unknown, unknown]> = {};
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  for (const key of keys) {
    if (NOISE.has(key)) continue;
    const from = before?.[key] ?? null;
    const to = after?.[key] ?? null;
    if (JSON.stringify(from) !== JSON.stringify(to)) changes[key] = [from, to];
  }
  return changes;
}

const toEntry = (row: Row): ActivityEntry => ({
  uuid: String(row.uuid),
  table: String(row.table_name),
  record_uuid: String(row.record_uuid),
  action: row.action as ActivityEntry["action"],
  changes: JSON.parse(String(row.changes)) as ActivityEntry["changes"],
  by: (row.actor_uuid as string | null) ?? null,
  by_name: (row.actor_name as string | null) ?? null,
  at: String(row.created_at),
});

/** History of every record. Written inside the same transaction as the change, so it cannot miss one. */
export const activityLog: IActivityLog = {
  async record(db, { table, record_uuid, action, before, after, actor }) {
    await db
      .insertInto("cx_activity")
      .values({
        uuid: uid(),
        table_name: table,
        record_uuid,
        action,
        // A delete lists no field changes (the whole record is in the snapshot).
        changes: JSON.stringify(
          action === "delete" ? {} : diff(before as Row | null, after as Row | null),
        ),
        // The record as it was before this change: what "restore this version" brings back.
        snapshot: before ? JSON.stringify(before) : null,
        actor_uuid: actor.uuid || null,
        actor_name: actor.name,
        ip: actor.ip ?? null,
        firm_id: actor.firmId ?? null,
      })
      .execute();
  },

  async history(db: MigrationDb, table: string, recordUuid: string, firmId?: number) {
    let query = db
      .selectFrom("cx_activity")
      .selectAll()
      .where("table_name", "=", table)
      .where("record_uuid", "=", recordUuid);
    if (firmId !== undefined) query = query.where("firm_id", "=", firmId);
    const rows = await query.orderBy("id", "desc").execute();
    return rows.map(toEntry);
  },

  async snapshot(
    db: MigrationDb,
    table: string,
    recordUuid: string,
    version: string,
    firmId?: number,
  ) {
    let query = db
      .selectFrom("cx_activity")
      .select("snapshot")
      .where("uuid", "=", version)
      .where("table_name", "=", table)
      .where("record_uuid", "=", recordUuid);
    if (firmId !== undefined) query = query.where("firm_id", "=", firmId);
    const row = await query.executeTakeFirst();
    return row?.snapshot ? (JSON.parse(String(row.snapshot)) as Row) : undefined;
  },
};

/** Recent activity across all modules (newest first), for the admin Activity page. */
export async function recentActivity(
  db: MigrationDb,
  filter: { table?: string; record?: string; page: number; perPage: number; firmId?: number },
): Promise<{ items: ActivityEntry[]; page: number; per_page: number }> {
  let query = db.selectFrom("cx_activity").selectAll();
  if (filter.table) query = query.where("table_name", "=", filter.table);
  if (filter.record) query = query.where("record_uuid", "=", filter.record);
  if (filter.firmId !== undefined) query = query.where("firm_id", "=", filter.firmId);
  const rows = await query
    .orderBy("id", "desc")
    .limit(filter.perPage)
    .offset((filter.page - 1) * filter.perPage)
    .execute();
  return { items: rows.map(toEntry), page: filter.page, per_page: filter.perPage };
}
