import type { PrivateFileRule } from "@codexsun/contracts";
import type { z } from "zod";
import type { Actor } from "../contracts/index.ts";
import type { MigrationDb } from "../database/connection.ts";
import { sql } from "../database/connection.ts";
import { HttpError } from "../http/errors.ts";
import type { ModuleLine } from "../module/define-module.ts";
import { fileRules, requireChange } from "./rules.ts";

type Link = { uuid: string; field: string; row: string | null };
type Values = Record<string, unknown>;
const invalid = () =>
  new HttpError(422, "validation", "A file does not belong to this field or record.");

/** Restore only files still owned by this exact record, field and row. */
export async function prepareRestoredFiles(
  db: MigrationDb,
  module: string,
  recordUuid: string,
  schema: z.ZodObject,
  lines: ModuleLine[],
  snapshot: Values,
  actor: Actor,
  prefix = "",
  row: string | null = null,
): Promise<void> {
  for (const [key, rule] of fileRules(schema)) {
    if (!Object.hasOwn(snapshot, key)) continue;
    const value = snapshot[key];
    const ids = rule.kind === "images" ? (Array.isArray(value) ? value : []) : value ? [value] : [];
    const kept: string[] = [];
    for (const id of ids) {
      if (typeof id !== "string") continue;
      const file = await db
        .selectFrom("cx_files")
        .selectAll()
        .where("uuid", "=", id)
        .where(sql<boolean>`${sql.ref("firm_id")} <=> ${actor.firmId ?? null}`)
        .where("deleted_at", "is", null)
        .forUpdate()
        .executeTakeFirst();
      if (
        !file ||
        file.module !== module ||
        Number(file.firm_id ?? 0) !== Number(actor.firmId ?? 0) ||
        file.record_uuid !== recordUuid ||
        file.field !== prefix + key ||
        (file.row_uuid ?? null) !== row
      )
        continue;
      if (!file.linked) {
        requireChange(actor, rule);
        const scheduled = await db
          .selectFrom("cx_files")
          .select("delete_on")
          .where("module", "=", module)
          .where(sql<boolean>`${sql.ref("firm_id")} <=> ${actor.firmId ?? null}`)
          .where("record_uuid", "=", recordUuid)
          .where("linked", "=", true)
          .where("deleted_at", "is", null)
          .where("delete_on", "is not", null)
          .orderBy("delete_on", "asc")
          .executeTakeFirst();
        await db
          .updateTable("cx_files")
          .set({ linked: true, delete_on: scheduled?.delete_on ?? null })
          .where("uuid", "=", id)
          .where(sql<boolean>`${sql.ref("firm_id")} <=> ${actor.firmId ?? null}`)
          .execute();
      }
      kept.push(id);
    }
    snapshot[key] = rule.kind === "images" ? kept : (kept[0] ?? null);
  }
  for (const line of lines) {
    const rows = snapshot[line.field];
    if (Array.isArray(rows))
      for (const child of rows as Values[])
        await prepareRestoredFiles(
          db,
          module,
          recordUuid,
          line.module.schema,
          line.lines ?? [],
          child,
          actor,
          prefix + line.field + ".",
          String(child.uuid),
        );
  }
}

function links(
  schema: z.ZodObject,
  lines: ModuleLine[],
  record: Values,
  prefix = "",
  row: string | null = null,
): Link[] {
  const result: Link[] = [];
  for (const [key, rule] of fileRules(schema)) {
    const value = record[key];
    const ids = rule.kind === "images" ? (Array.isArray(value) ? value : []) : value ? [value] : [];
    for (const id of ids) result.push({ uuid: String(id), field: prefix + key, row });
  }
  for (const line of lines) {
    const rows = record[line.field];
    if (Array.isArray(rows))
      for (const item of rows as Values[])
        result.push(
          ...links(
            line.module.schema,
            line.lines ?? [],
            item,
            prefix + line.field + ".",
            String(item.uuid),
          ),
        );
  }
  return result;
}

/** Reconcile all links after the entire record tree has been saved, in its transaction. */
export async function syncPrivateFiles(
  db: MigrationDb,
  module: string,
  recordUuid: string,
  schema: z.ZodObject,
  lines: ModuleLine[],
  record: Values,
  actor: Actor,
  previous?: Values,
) {
  const rules = new Map<string, PrivateFileRule>();
  const collect = (s: z.ZodObject, children: ModuleLine[], prefix: string) => {
    for (const [key, rule] of fileRules(s)) rules.set(prefix + key, rule);
    for (const child of children)
      collect(child.module.schema, child.lines ?? [], prefix + child.field + ".");
  };
  collect(schema, lines, "");
  if (!rules.size) return;
  const desired = links(schema, lines, record);
  if (previous) {
    const old = links(schema, lines, previous);
    const group = (items: Link[]) => {
      const groups = new Map<string, string[]>();
      for (const item of items) {
        const key = JSON.stringify([item.field, item.row]);
        groups.set(key, [...(groups.get(key) ?? []), item.uuid]);
      }
      return groups;
    };
    const before = group(old),
      after = group(desired);
    for (const key of new Set([...before.keys(), ...after.keys()]))
      if (JSON.stringify(before.get(key) ?? []) !== JSON.stringify(after.get(key) ?? []))
        requireChange(actor, rules.get((JSON.parse(key) as string[])[0]!)!);
  }
  if (new Set(desired.map((link) => link.uuid)).size !== desired.length) throw invalid();
  const current = await db
    .selectFrom("cx_files")
    .selectAll()
    .where("module", "=", module)
    .where("record_uuid", "=", recordUuid)
    .where(sql<boolean>`${sql.ref("firm_id")} <=> ${actor.firmId ?? null}`)
    .where("linked", "=", true)
    .where("deleted_at", "is", null)
    .orderBy("uuid")
    .forUpdate()
    .execute();
  const byId = new Map(current.map((file) => [String(file.uuid), file]));
  for (const link of [...desired].sort((a, b) => a.uuid.localeCompare(b.uuid))) {
    const file =
      byId.get(link.uuid) ??
      (await db
        .selectFrom("cx_files")
        .selectAll()
        .where("uuid", "=", link.uuid)
        .where(sql<boolean>`${sql.ref("firm_id")} <=> ${actor.firmId ?? null}`)
        .where("deleted_at", "is", null)
        .forUpdate()
        .executeTakeFirst());
    if (
      !file ||
      file.module !== module ||
      Number(file.firm_id ?? 0) !== Number(actor.firmId ?? 0) ||
      file.field !== link.field
    )
      throw invalid();
    const same =
      file.record_uuid === recordUuid &&
      (file.row_uuid ?? null) === link.row &&
      Boolean(file.linked);
    if (!same) {
      requireChange(actor, rules.get(link.field)!);
      if (file.attached_at || file.uploaded_by !== actor.uuid || file.delete_on || file.locked_at)
        throw invalid();
      const rule = rules.get(link.field)!;
      if (rule.kind !== "file" && !String(file.type).startsWith("image/")) throw invalid();
      await db
        .updateTable("cx_files")
        .set({
          record_uuid: recordUuid,
          row_uuid: link.row,
          attached_at: sql`CURRENT_TIMESTAMP`,
          linked: true,
          updated_by: actor.uuid || null,
        })
        .where("uuid", "=", link.uuid)
        .where(sql<boolean>`${sql.ref("firm_id")} <=> ${actor.firmId ?? null}`)
        .execute();
    }
  }
  const wanted = new Set(desired.map((link) => link.uuid));
  for (const file of current)
    if (!wanted.has(String(file.uuid))) {
      const rule = rules.get(String(file.field));
      if (rule) requireChange(actor, rule);
      await db
        .updateTable("cx_files")
        .set({
          linked: false,
          ...(!file.locked_at ? { delete_on: sql`CURRENT_TIMESTAMP` } : {}),
          updated_by: actor.uuid || null,
        })
        .where("uuid", "=", file.uuid)
        .where(sql<boolean>`${sql.ref("firm_id")} <=> ${actor.firmId ?? null}`)
        .execute();
    }
}
