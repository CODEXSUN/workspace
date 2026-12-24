import { rm } from "node:fs/promises";
import { type Actor, SYSTEM } from "../contracts/index.ts";
import { type Database, type MigrationDb, sql } from "../database/connection.ts";
import { inTransaction } from "../database/transaction.ts";
import { uid } from "../database/uid.ts";
import { HttpError } from "../http/errors.ts";
import { clearFilePlace, fileModule, MissingFilePlace } from "./registry.ts";
import { cleanTemporaryFiles, filePath, isFileId } from "./storage.ts";

type Warn = (message: string) => void;
async function audit(db: MigrationDb, file: Record<string, unknown>, table: string, actor: Actor, detail: Record<string, unknown>) {
  await db.insertInto("cx_activity").values({
    uuid: uid(), table_name: table, record_uuid: String(file.record_uuid ?? "00000000"),
    action: "file-delete", changes: JSON.stringify({ file: [null, file.uuid], ...detail }), snapshot: null,
    actor_uuid: actor.uuid || null, actor_name: actor.name, ip: actor.ip ?? null,
  }).execute();
}
async function markDeleted(db: MigrationDb, registry: Database, file: Record<string, unknown>, actor: Actor) {
  if (file.deleted_at) return undefined;
  let table = "cx_files";
  let warning: string | undefined;
  if (file.record_uuid) {
    try {
      const module = fileModule(registry, String(file.module));
      table = module.table;
      await clearFilePlace(db, module, file);
    } catch (error) {
      if (!(error instanceof MissingFilePlace) && (error as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw error;
      warning = `Private file ${file.uuid} has no place to clear: ${String(error)}`;
    }
  }
  await audit(db, file, table, actor, {});
  await db.updateTable("cx_files").set({ deleted_at: sql`CURRENT_TIMESTAMP`, linked: false })
    .where("uuid", "=", file.uuid).execute();
  return warning;
}
// Keep the tombstone until both disk files are gone, so a crash or sharing violation can be retried.
async function finishDeletion(db: Database, file: Record<string, unknown>, warn: Warn): Promise<boolean> {
  const id = String(file.uuid);
  for (const thumb of [false, ...(String(file.type).startsWith("image/") ? [true] : [])]) {
    try { await rm(filePath(id, thumb)); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      warn(`Private file ${id}${thumb ? " thumbnail" : ""} could not be removed: ${String(error)}`);
      return false;
    }
  }
  const result = await db.deleteFrom("cx_files").where("uuid", "=", id).where("deleted_at", "is not", null).where("locked_at", "is", null).executeTakeFirst();
  return Number(result.numDeletedRows) > 0;
}

/** Locks issued files against replacement cleanup, retention and explicit deletion. */
export async function lockFiles(db: Database, files: string[], reason: string, actor: Actor = SYSTEM) {
  if (!reason.trim() || files.some((id) => !isFileId(id))) throw new HttpError(422, "validation", "Invalid file lock.");
  await inTransaction(db, async (trx) => {
    for (const id of [...new Set(files)].sort()) {
      const file = await trx.selectFrom("cx_files").selectAll().where("uuid", "=", id).where("deleted_at", "is", null).forUpdate().executeTakeFirst();
      if (!file?.attached_at || !file.linked) throw new HttpError(422, "validation", "Only attached files can be locked.");
      if (!file.locked_at) await trx.updateTable("cx_files").set({
        locked_at: sql`CURRENT_TIMESTAMP`, lock_reason: reason.trim().slice(0, 190), delete_on: null, updated_by: actor.uuid || null,
      }).where("uuid", "=", id).execute();
    }
  });
}

export async function setDeleteDate(db: Database, module: string, record: string, date: Date | string) {
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) throw new HttpError(422, "validation", "Invalid deletion date.");
  await inTransaction(db, async (trx) => {
    await trx.updateTable("cx_files").set({ delete_on: parsed }).where("module", "=", module)
      .where("record_uuid", "=", record).where("locked_at", "is", null).where("deleted_at", "is", null).where("linked", "=", true).execute();
    await trx.updateTable("cx_files").set({ delete_on: sql`LEAST(COALESCE(delete_on, ${parsed}), ${parsed})` })
      .where("module", "=", module).where("record_uuid", "=", record).where("locked_at", "is", null).where("deleted_at", "is", null).where("linked", "=", false).execute();
  });
}

/** Delete a record's files, retaining locked files and returning their identifiers. */
export async function deleteFilesOf(db: Database, module: string, record: string, actor: Actor = SYSTEM, warn: Warn = console.warn): Promise<string[]> {
  const result = await inTransaction(db, async (trx) => {
    const files = await trx.selectFrom("cx_files").selectAll().where("module", "=", module)
      .where("record_uuid", "=", record).orderBy("uuid").forUpdate().execute();
    const retained: string[] = [], removed: typeof files = [], warnings: string[] = [];
    for (const file of files) {
      if (file.locked_at) {
        retained.push(String(file.uuid));
        await audit(trx, file, fileModule(db, module).table, actor, { retained: [null, true], reason: [null, file.lock_reason] });
      } else {
        const warning = await markDeleted(trx, db, file, actor);
        if (warning) warnings.push(warning);
        removed.push(file);
      }
    }
    return { retained, removed, warnings };
  });
  for (const warning of result.warnings) warn(warning);
  for (const file of result.removed) await finishDeletion(db, file, warn);
  return result.retained;
}

/** Lock and recheck each candidate so multiple servers can run the job. */
export async function cleanPrivateFiles(db: Database, warn: Warn = console.warn): Promise<number> {
  await cleanTemporaryFiles(warn);
  const expired = sql<boolean>`(locked_at IS NULL AND (deleted_at IS NOT NULL OR (delete_on IS NOT NULL AND delete_on <= CURRENT_TIMESTAMP) OR (attached_at IS NULL AND created_at < DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 24 HOUR))))`;
  const candidates = await db.selectFrom("cx_files").select("uuid").where(expired).limit(1000).execute();
  let count = 0;
  for (const { uuid } of candidates) {
    try {
      const pending = await inTransaction(db, async (trx) => {
        const file = await trx.selectFrom("cx_files").selectAll().where("uuid", "=", uuid).where(expired).forUpdate().executeTakeFirst();
        if (!file) return undefined;
        const warning = await markDeleted(trx, db, file, SYSTEM);
        return { file, warning };
      });
      if (pending?.warning) warn(pending.warning);
      if (pending && await finishDeletion(db, pending.file, warn)) count++;
    } catch (error) { warn(`Private file cleanup failed for ${uuid}: ${String(error)}`); }
  }
  return count;
}
