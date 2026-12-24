import type { z } from "zod";
import type { Database, MigrationDb } from "../database/connection.ts";
import { physicalTable } from "../database/prefix.ts";
import type { ModuleLine } from "../module/define-module.ts";
import { fileRules } from "./rules.ts";

export type FileModule = { name: string; table: string; schema: z.ZodObject; lines: ModuleLine[] };
const modules = new WeakMap<Database, Map<string, FileModule>>();
export class MissingFilePlace extends Error {}
export function registerFileModule(db: Database, module: FileModule) {
  let registry = modules.get(db);
  if (!registry) modules.set(db, registry = new Map());
  registry.set(module.name, module);
}
export function fileModule(db: Database, name: string): FileModule {
  const module = modules.get(db)?.get(name);
  if (!module) throw new MissingFilePlace(`Private file module '${name}' is not registered.`);
  return module;
}

/** Clear only the matching place, including rows and parents that are soft deleted. */
export async function clearFilePlace(db: MigrationDb, module: FileModule, file: Record<string, unknown>) {
  if (!file.record_uuid) return;
  const path = String(file.field).split(".");
  const key = path.pop()!;
  let schema = module.schema, children = module.lines, table = physicalTable(module.table);
  const tables: string[] = [];
  for (const part of path) {
    const line = children.find((item) => item.field === part);
    if (!line) throw new MissingFilePlace("Unknown private file line.");
    tables.push(physicalTable(line.module.table));
    schema = line.module.schema;
    children = line.lines ?? [];
  }
  const rule = fileRules(schema).get(key);
  if (!rule) throw new MissingFilePlace("Unknown private file field.");
  const root = await db.selectFrom(table).select("id").where("uuid", "=", file.record_uuid).forUpdate().executeTakeFirst();
  if (!root) throw new MissingFilePlace("Private file parent is missing.");
  let row: Record<string, unknown> | undefined;
  let parentId: unknown;
  for (let i = tables.length - 1; i >= 0; i--) {
    const query = db.selectFrom(tables[i]!).selectAll();
    row = await (i === tables.length - 1 ? query.where("uuid", "=", file.row_uuid) : query.where("id", "=", parentId)).forUpdate().executeTakeFirst();
    if (!row) throw new MissingFilePlace("Private file row is missing.");
    parentId = row.parent_id;
  }
  if (tables.length && String(parentId) !== String(root.id)) throw new MissingFilePlace("Private file row belongs to another record.");
  table = tables.at(-1) ?? table;
  row ??= await db.selectFrom(table).selectAll().where("uuid", "=", file.record_uuid).forUpdate().executeTakeFirst();
  if (!row) throw new MissingFilePlace("Private file place is missing.");
  let value = row[key];
  if (rule.kind === "images") {
    if (typeof value === "string") value = JSON.parse(value);
    if (!Array.isArray(value) || !value.includes(file.uuid)) return;
    value = JSON.stringify(value.filter((id) => id !== file.uuid));
  } else {
    if (value !== file.uuid) return;
    value = null;
  }
  await db.updateTable(table).set({ [key]: value }).where("uuid", "=", row.uuid).execute();
}
