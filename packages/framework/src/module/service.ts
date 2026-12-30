import type {
  ActivityEntry,
  BaseRecord,
  ListQuery,
  ListResult,
  ScrollResult,
} from "@codexsun/contracts";
import type { Actor, IService } from "../contracts/index.ts";
import { physicalTable } from "../database/prefix.ts";
import { prepareRestoredFiles, syncPrivateFiles } from "../files/attach.ts";
import { HttpError } from "../http/errors.ts";
import { ServiceBase } from "./service-base.ts";

export type { ServiceDeps } from "./service-base.ts";

type Values = Record<string, unknown>;
type ReferenceUse = { label: string; count: number };

function pluralLabel(label: string) {
  if (/[^aeiou]y$/iu.test(label)) return `${label.slice(0, -1)}ies`;
  if (/(?:s|x|ch|sh)$/iu.test(label)) return `${label}es`;
  return `${label}s`;
}

/** Validates, saves and records each module change in one transaction. */
const NOT_RESTORED = new Set(["uuid", "created_by", "updated_by", "created_at", "updated_at"]);

export class Service<T extends BaseRecord> extends ServiceBase<T> implements IService<T> {
  private async validateReferences(
    values: Values,
    previous?: Values,
    db: import("../database/connection.ts").MigrationDb = this.db,
    actor?: Actor,
  ) {
    for (const reference of this.deps.references ?? []) {
      if (!Object.hasOwn(values, reference.field)) continue;
      const uuid = values[reference.field];
      if (uuid == null || uuid === "") continue;
      let query = db
        .selectFrom(physicalTable(reference.table))
        .select(["uuid", "deleted_at", "is_active"])
        .where("uuid", "=", String(uuid));
      if (
        this.deps.firmScopedTables?.has(reference.table) ||
        this.deps.firmScopedTables?.has(physicalTable(reference.table))
      ) {
        if (!actor?.firmId)
          throw new HttpError(
            403,
            "firm-required",
            "Choose an active firm before using this reference.",
          );
        query = query.where("firm_id", "=", actor.firmId);
      }
      const target = await query.forUpdate().executeTakeFirst();
      if (!target || target.deleted_at)
        throw new HttpError(
          422,
          "invalid",
          `Choose an existing ${reference.label} for ${reference.field}.`,
        );
      if (
        (target.is_active === false || target.is_active === 0) &&
        previous?.[reference.field] !== uuid
      )
        throw new HttpError(
          422,
          "invalid",
          `Choose an active ${reference.label} for ${reference.field}.`,
        );
    }
  }
  private async ensureNotReferenced(
    uuid: string,
    db: import("../database/connection.ts").MigrationDb,
    actor: Actor,
  ) {
    for (const reference of this.deps.incomingReferences ?? []) {
      let query = db
        .selectFrom(physicalTable(reference.table))
        .select((eb) => eb.fn.countAll<number>().as("count"))
        .where(reference.field, "=", uuid)
        .where("deleted_at", "is", null);
      if (
        this.deps.firmScopedTables?.has(reference.table) ||
        this.deps.firmScopedTables?.has(physicalTable(reference.table))
      ) {
        if (!actor.firmId)
          throw new HttpError(
            403,
            "firm-required",
            "Choose an active firm before using this reference.",
          );
        query = query.where("firm_id", "=", actor.firmId);
      }
      const result = await query.executeTakeFirst();
      const count = Number(result?.count ?? 0);
      if (count)
        throw new HttpError(
          409,
          "conflict",
          `Cannot delete this ${this.deps.label.toLowerCase()}; ${count} ${reference.label.toLowerCase()} record${count === 1 ? "" : "s"} still use it.`,
        );
    }
  }
  private async referenceUsages(
    uuid: string,
    db: import("../database/connection.ts").MigrationDb,
    actor: Actor,
  ): Promise<ReferenceUse[]> {
    if (!this.deps.incomingReferencesProven)
      throw new HttpError(
        409,
        "reference-unknown",
        `Cannot prove whether this ${this.deps.label.toLowerCase()} is used; deletion was refused.`,
      );
    const counts = new Map<string, number>();
    for (const reference of this.deps.incomingReferences ?? []) {
      let query = db
        .selectFrom(physicalTable(reference.table))
        .select((eb) => eb.fn.countAll<number>().as("count"))
        .where(reference.field, "=", uuid);
      if (
        this.deps.firmScopedTables?.has(reference.table) ||
        this.deps.firmScopedTables?.has(physicalTable(reference.table))
      ) {
        if (!actor.firmId)
          throw new HttpError(
            403,
            "firm-required",
            "Choose an active firm before using this reference.",
          );
        query = query.where("firm_id", "=", actor.firmId);
      }
      let result;
      try {
        result = await query.executeTakeFirst();
      } catch {
        throw new HttpError(
          409,
          "reference-unknown",
          `Cannot prove whether this ${this.deps.label.toLowerCase()} is used; deletion was refused.`,
        );
      }
      const count = Number(result?.count ?? 0);
      if (count) counts.set(reference.label, (counts.get(reference.label) ?? 0) + count);
    }
    return [...counts].map(([label, count]) => ({ label: pluralLabel(label), count }));
  }
  private syncFiles(
    db: import("../database/connection.ts").MigrationDb,
    uuid: string,
    record: Values,
    actor: Actor,
    previous?: Values,
  ) {
    return syncPrivateFiles(
      db,
      this.deps.moduleName ?? this.deps.repo.name,
      uuid,
      this.deps.schema,
      this.deps.lines ?? [],
      record,
      actor,
      previous,
    );
  }
  /**
   * Last check before a change is written: runs in the same transaction, after the record is locked.
   * Override it for rules that depend on the present state (owner of the record, already sent, approved)
   * and throw an HttpError to refuse. New files join a record only through update, so they are covered too.
   */
  protected async guardLocked(
    _action: "update" | "delete" | "restore",
    _current: T,
    _actor: Actor,
    _db: import("../database/connection.ts").MigrationDb,
    _values?: Readonly<Values>,
  ): Promise<void> {}

  private async rejectReservedDefault(
    uuid: string,
    record: T,
    db: import("../database/connection.ts").MigrationDb,
    actor: Actor,
  ) {
    if (!this.deps.reservedDefault) return;
    const visibleId = Number((record as { id?: unknown }).id);
    const id =
      Number.isInteger(visibleId) && visibleId > 0
        ? visibleId
        : await this.internalId(uuid, db, true, actor);
    if (id === 1) throw new HttpError(409, "conflict", "The default row cannot be changed.");
  }

  list(query: ListQuery, actor?: Actor): Promise<ListResult<T>> {
    return this.repoFor(actor).list(query);
  }

  scroll(query: ListQuery, actor?: Actor): Promise<ScrollResult<T>> {
    return this.repoFor(actor).scroll(query);
  }

  async get(uuid: string, actor?: Actor): Promise<T> {
    const record = await this.repoFor(actor).find(uuid);
    if (!record) throw this.notFound();
    if (!this.deps.lines?.length) return record;
    const id = await this.internalId(uuid, this.db, false, actor);
    if (id === undefined) throw this.notFound();
    return this.addVersion(await this.attachLines(record, id)) as T;
  }

  async create(input: unknown, actor: Actor): Promise<T> {
    const split = this.splitLines(this.deps.schema.parse(input) as Values);
    let values = split.record;
    for (const behaviour of this.deps.behaviours)
      values = (await behaviour.beforeCreate?.(values, actor)) ?? values;
    values = await this.beforeCreate(values, actor);

    return this.inTransaction(actor, async (repo, log, db) => {
      await this.validateReferences(values, undefined, db, actor);
      for (const behaviour of this.deps.behaviours)
        values = (await behaviour.beforeInsert?.(values, actor, db)) ?? values;
      const record = await repo.insert(values, actor);
      if (!this.deps.lines?.length) {
        await this.syncFiles(db, record.uuid, record as unknown as Values, actor);
        await log("create", record.uuid, null, record);
        await this.afterSave(record, actor);
        return record;
      }
      const id = await this.internalId(record.uuid, db, false, actor);
      if (id === undefined)
        throw new HttpError(500, "internal", "Could not find the saved record.");
      for (const line of this.deps.lines ?? []) {
        const rows = split.lines[line.field];
        if (rows) await this.syncLines(line, id, rows, actor, db);
      }
      const after = await this.attachLines(record, id, db);
      await this.syncFiles(db, record.uuid, after, actor);
      await log("create", record.uuid, null, after);
      await this.afterSave(record, actor);
      return this.addVersion(after) as T;
    });
  }

  async update(uuid: string, input: unknown, actor: Actor): Promise<T> {
    const expectedVersion =
      typeof (input as Values | null)?.version === "string"
        ? String((input as Values).version)
        : "";
    // Only the fields that were sent change (schema defaults must not overwrite fields that were left out).
    const sent = new Set(Object.keys((input ?? {}) as Values));
    const split = this.splitLines(this.deps.schema.partial().parse(input) as Values);
    let values = Object.fromEntries(Object.entries(split.record).filter(([key]) => sent.has(key)));
    for (const behaviour of this.deps.behaviours)
      values = (await behaviour.beforeUpdate?.(values, actor)) ?? values;
    values = await this.beforeUpdate(uuid, values, actor);

    return this.inTransaction(actor, async (repo, log, db) => {
      const locked = await repo.lock(uuid);
      if (!locked) throw this.notFound();
      await this.rejectReservedDefault(uuid, locked, db, actor);
      await this.guardLocked("update", locked, actor, db, input as Values);
      await this.validateReferences(values, locked as unknown as Values, db, actor);
      if (!this.deps.lines?.length) {
        const { deleted_at: _deleted, ...before } = locked;
        const record = (await repo.update(uuid, values, actor)) as T;
        await this.syncFiles(
          db,
          uuid,
          record as unknown as Values,
          actor,
          locked as unknown as Values,
        );
        await log("update", uuid, before, record);
        await this.afterSave(record, actor);
        return record;
      }
      const id = await this.internalId(uuid, db, false, actor);
      if (id === undefined) throw this.notFound();
      const before = await this.attachLines(locked, id, db);
      delete before.deleted_at;
      // Lines are replaced as a whole, so changing them needs the version that was opened.
      // A change of other fields only (status, suspend) needs no version; one that is sent is still checked.
      const sendsLines = (this.deps.lines ?? []).some((line) => sent.has(line.field));
      if (isVersionConflict(sendsLines, expectedVersion, String(this.addVersion(before).version)))
        throw new HttpError(
          409,
          "conflict",
          `This ${this.deps.label.toLowerCase()} changed since you opened it. Reload before saving.`,
        );
      const record = (await repo.update(uuid, values, actor)) as T;
      for (const line of this.deps.lines ?? []) {
        const rows = split.lines[line.field];
        if (rows) await this.syncLines(line, id, rows, actor, db);
      }
      const after = await this.attachLines(record, id, db);
      await this.syncFiles(db, uuid, after, actor, before);
      await log("update", uuid, before, after);
      await this.afterSave(record, actor);
      return this.addVersion(after) as T;
    });
  }

  async delete(uuid: string, actor: Actor): Promise<void> {
    if (this.deps.deletePolicy === "suspend-only") {
      await this.suspend(uuid, actor);
      return;
    }
    await this.beforeDelete(uuid, actor);
    await this.inTransaction(actor, async (repo, log, db) => {
      const locked = await repo.lock(uuid);
      if (!locked) throw this.notFound();
      await this.rejectReservedDefault(uuid, locked, db, actor);
      await this.guardLocked("delete", locked, actor, db);
      if (this.deps.deletePolicy === "when-unused") {
        const usages = await this.referenceUsages(uuid, db, actor);
        if (usages.length)
          throw new HttpError(
            409,
            "record-in-use",
            `This ${this.deps.label.toLowerCase()} is used and cannot be deleted.`,
            undefined,
            { usages },
          );
        if (!this.deps.activity)
          throw new HttpError(
            503,
            "history-unavailable",
            "History is unavailable; deletion was refused.",
          );
      } else await this.ensureNotReferenced(uuid, db, actor);
      if (!this.deps.lines?.length) {
        const { deleted_at: _deleted, ...before } = locked;
        await log("delete", uuid, before, null);
        if (this.deps.deletePolicy === "when-unused") {
          if (!(await repo.hardDelete(uuid))) throw this.notFound();
        } else if (!(await repo.softDelete(uuid, actor))) throw this.notFound();
        return;
      }
      const id = await this.internalId(uuid, db, false, actor);
      if (id === undefined) throw this.notFound();
      const before = await this.attachLines(locked, id, db);
      delete before.deleted_at;
      for (const line of this.deps.lines ?? [])
        await this.lineService(line, db).deleteLinesForParent(id, actor);
      await log("delete", uuid, before, null);
      if (this.deps.deletePolicy === "when-unused") {
        if (!(await repo.hardDelete(uuid))) throw this.notFound();
      } else if (!(await repo.softDelete(uuid, actor))) throw this.notFound();
    });
  }

  async suspend(uuid: string, actor: Actor): Promise<T> {
    await this.beforeDelete(uuid, actor);
    return this.inTransaction(actor, async (repo, log, db) => {
      const locked = await repo.lock(uuid);
      if (!locked) throw this.notFound();
      await this.rejectReservedDefault(uuid, locked, db, actor);
      await this.guardLocked("delete", locked, actor, db);
      if (!locked.is_active) return locked as T;
      const { deleted_at: _deleted, ...before } = locked;
      const record = (await repo.update(uuid, { is_active: false }, actor)) as T;
      await log("update", uuid, before, record);
      return record;
    });
  }

  async restore(uuid: string, actor: Actor, version?: string): Promise<T> {
    return this.inTransaction(actor, async (repo, log, db) => {
      const current = await repo.lock(uuid, true);
      if (!current) throw this.notFound();
      await this.rejectReservedDefault(uuid, current, db, actor);
      await this.guardLocked("restore", current, actor, db);
      if (!current.deleted_at && this.deps.deletePolicy && !current.is_active && !version) {
        const { deleted_at: _deleted, ...before } = current;
        const record = (await repo.update(uuid, { is_active: true }, actor)) as T;
        await log("restore", uuid, before, record);
        return record;
      }
      let values: Values = {};
      let snapshot: Values | undefined;
      if (version) {
        snapshot = (await this.deps.activity?.snapshot(
          db,
          repo.name,
          uuid,
          version,
          actor.firmId,
        )) as Values | undefined;
        if (!snapshot)
          throw new HttpError(404, "not-found", "That version was not found in the history.");
      } else if (!current.deleted_at) {
        throw new HttpError(
          409,
          "conflict",
          `${this.deps.label} is not deleted. Pick a version to roll back to.`,
        );
      } else if (this.deps.lines?.length) {
        const deletion = (
          await this.deps.activity?.history(db, repo.name, uuid, actor.firmId)
        )?.find((entry) => entry.action === "delete");
        if (deletion)
          snapshot = (await this.deps.activity?.snapshot(
            db,
            repo.name,
            uuid,
            deletion.uuid,
            actor.firmId,
          )) as Values | undefined;
      }
      if (snapshot) {
        snapshot = structuredClone(snapshot);
        await prepareRestoredFiles(
          db,
          this.deps.moduleName ?? repo.name,
          uuid,
          this.deps.schema,
          this.deps.lines ?? [],
          snapshot,
          actor,
        );
        if (version) {
          const lineFields = new Set((this.deps.lines ?? []).map((line) => line.field));
          values = Object.fromEntries(
            Object.entries(snapshot).filter(
              ([key]) =>
                !NOT_RESTORED.has(key) &&
                !lineFields.has(key) &&
                (!lineFields.size || key !== "version"),
            ),
          );
        }
      }
      const { deleted_at: _deleted, ...currentRecord } = current;
      if (!this.deps.lines?.length) {
        const record = (await repo.restore(uuid, values, actor)) as T;
        await this.syncFiles(
          db,
          uuid,
          record as unknown as Values,
          actor,
          currentRecord as unknown as Values,
        );
        await log("restore", uuid, currentRecord, record);
        return record;
      }
      const id = await this.internalId(uuid, db, true, actor);
      if (id === undefined) throw this.notFound();
      const before = current.deleted_at
        ? currentRecord
        : await this.attachLines(currentRecord as unknown as T, id, db);
      const record = (await repo.restore(uuid, values, actor)) as T;
      for (const line of this.deps.lines ?? []) {
        const value = snapshot?.[line.field];
        const rows = Array.isArray(value) ? value : [];
        await this.restoreLines(line, id, rows, actor, db);
      }
      const after = await this.attachLines(record, id, db);
      await this.syncFiles(db, uuid, after, actor, current.deleted_at ? undefined : before);
      await log("restore", uuid, before, after);
      return this.addVersion(after) as T;
    });
  }

  async history(uuid: string, actor?: Actor): Promise<ActivityEntry[]> {
    if (!this.deps.activity) return [];
    const repo = this.repoFor(actor);
    if (!(await repo.findWithDeleted(uuid))) throw this.notFound();
    return this.deps.activity.history(this.deps.db, repo.name, uuid, actor?.firmId);
  }
}

/** Parent with lines: lines need the opened version; other fields need none, but a sent version is still checked. */
export function isVersionConflict(sendsLines: boolean, expected: string, current: string): boolean {
  if (!expected) return sendsLines;
  return expected !== current;
}
