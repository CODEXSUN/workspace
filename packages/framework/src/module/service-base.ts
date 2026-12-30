import { createHash } from "node:crypto";
import type { BaseRecord } from "@codexsun/contracts";
import type { z } from "zod";
import type { Actor, IActivityLog, IBehaviour } from "../contracts/index.ts";
import type { Database, MigrationDb } from "../database/connection.ts";
import { inTransaction } from "../database/transaction.ts";
import { HttpError } from "../http/errors.ts";
import type { ModuleLine } from "./define-module.ts";
import type { Repository } from "./repository.ts";

type Values = Record<string, unknown>;

/** Everything a service needs. defineModule() builds it; a module never does. */
export type ServiceDeps<T extends BaseRecord> = {
  moduleName?: string;
  db: Database;
  repo: Repository<T>;
  schema: z.ZodObject;
  label: string;
  behaviours: IBehaviour[];
  /** History writer. Missing only for seeds (no history for sample data). */
  activity?: IActivityLog;
  lines?: ModuleLine[];
  lineOf?: string;
  references?: Array<{ field: string; table: string; label: string }>;
  incomingReferences?: Array<{ field: string; table: string; label: string }>;
  deletePolicy?: "when-unused" | "suspend-only";
  incomingReferencesProven?: boolean;
  firmScoped?: boolean;
  reservedDefault?: boolean;
  firmScopedTables?: ReadonlySet<string>;
};

/**
 * Shared service hooks and transaction support, including ordered child records.
 */
export abstract class ServiceBase<T extends BaseRecord> {
  protected readonly deps: ServiceDeps<T>;

  constructor(deps: ServiceDeps<T>) {
    this.deps = deps;
  }

  /** The module's repository (its own class when the module has one). */
  protected get repo(): Repository<T> {
    return this.deps.repo;
  }

  protected repoFor(actor?: Actor): Repository<T> {
    if (!this.deps.firmScoped) return this.repo;
    if (!actor?.firmId)
      throw new HttpError(403, "firm-required", "Choose an active firm before using this module.");
    return this.repo.withFirm(actor.firmId);
  }

  /** Physical table name for internal child-row queries. */
  get storageTable(): string {
    return this.deps.repo.table;
  }

  /** The database, for any query (Kysely: this.db.selectFrom(...), or sql`...`). */
  protected get db(): Database {
    return this.deps.db;
  }

  protected splitLines(values: Values) {
    const lines: Record<string, unknown[]> = {};
    const fields = new Set((this.deps.lines ?? []).map((line) => line.field));
    const record = { ...values };
    for (const field of fields) {
      if (Object.hasOwn(record, field)) {
        const value = record[field];
        if (Array.isArray(value)) lines[field] = value;
        delete record[field];
      }
    }
    return { record, lines };
  }

  protected lineService(line: ModuleLine, db: MigrationDb = this.db) {
    return line.module.createService(db, undefined, line.lines ?? []);
  }

  private requireLineModule() {
    if (!this.deps.lineOf) throw new Error("Only a line module can be saved beneath a parent.");
  }

  protected async internalId(
    uuid: string,
    db: MigrationDb = this.db,
    withDeleted = false,
    actor?: Actor,
  ) {
    if (this.deps.firmScoped && !actor?.firmId)
      throw new HttpError(403, "firm-required", "Choose an active firm before using this module.");
    let query = db.selectFrom(this.repo.table).select("id").where("uuid", "=", uuid);
    if (!withDeleted) query = query.where("deleted_at", "is", null);
    if (this.deps.firmScoped && actor?.firmId !== undefined)
      query = query.where("firm_id", "=", actor.firmId);
    const row = await query.executeTakeFirst();
    return row ? Number(row.id) : undefined;
  }

  protected async attachLines(record: T, id: number, db: MigrationDb = this.db): Promise<Values> {
    const result: Values = { ...record };
    for (const line of this.deps.lines ?? []) {
      result[line.field] = await this.lineService(line, db).getLines(id);
    }
    return result;
  }

  protected addVersion(record: Values): Values {
    const { deleted_at: _deleted, ...clean } = record;
    if (!this.deps.lines?.length) return clean;
    const version = createHash("sha256").update(JSON.stringify(clean)).digest("base64url");
    return { ...clean, version };
  }

  private normalizeLine(record: T): T {
    const parsed = this.deps.schema.partial().parse(record) as Values;
    return {
      ...record,
      ...Object.fromEntries(
        Object.keys(record)
          .filter((key) => Object.hasOwn(parsed, key))
          .map((key) => [key, parsed[key]]),
      ),
    } as T;
  }

  /** Active children, in the saved array order. Used by a parent service. */
  async getLines(parentId: number): Promise<Values[]> {
    this.requireLineModule();
    const rows = await this.db
      .selectFrom(this.repo.table)
      .select(["id", "uuid"])
      .where("parent_id", "=", parentId)
      .where("deleted_at", "is", null)
      .orderBy("position", "asc")
      .execute();
    const result: Values[] = [];
    for (const row of rows) {
      const record = await this.repo.find(String(row.uuid));
      if (record) {
        result.push(
          this.addVersion(await this.attachLines(this.normalizeLine(record), Number(row.id))),
        );
      }
    }
    return result;
  }

  protected async syncLines(
    config: ModuleLine,
    parentId: number,
    rows: unknown[],
    actor: Actor,
    db: MigrationDb = this.db,
  ) {
    const service = this.lineService(config, db);
    const active = await db
      .selectFrom(service.storageTable)
      .select("uuid")
      .where("parent_id", "=", parentId)
      .where("deleted_at", "is", null)
      .execute();
    const existing = new Set(active.map((row) => String(row.uuid)));
    const kept = new Set<string>();
    for (const [position, value] of rows.entries()) {
      const line = value as Values;
      const uuid = typeof line.uuid === "string" ? line.uuid : undefined;
      const path = `${config.field}[${position}]`;
      if (uuid) {
        if (!existing.has(uuid) || kept.has(uuid))
          throw new HttpError(
            422,
            "validation",
            `${path}.uuid does not belong to this parent or is repeated.`,
          );
        kept.add(uuid);
        await service.updateLine(uuid, line, parentId, position, actor, path);
      } else {
        await service.createLine(line, parentId, position, actor, path);
      }
    }
    for (const uuid of existing)
      if (!kept.has(uuid)) await service.deleteLine(uuid, parentId, actor);
  }

  /** Inserts one child through its module schema and behaviours. Called only by a parent service. */
  async createLine(
    input: unknown,
    parentId: number,
    position: number,
    actor: Actor,
    path: string,
  ): Promise<Values> {
    this.requireLineModule();
    const raw = { ...(input as Values) };
    delete raw.uuid;
    const parsed = this.deps.schema.parse(raw) as Values;
    const split = this.splitLines(parsed);
    let values = split.record;
    try {
      for (const behaviour of this.deps.behaviours)
        values = (await behaviour.beforeCreate?.(values, actor)) ?? values;
      values = await this.beforeCreate(values, actor);
    } catch (error) {
      throw new HttpError(422, "validation", `${path}: ${(error as Error).message}`);
    }
    return this.inTransaction(actor, async (repo, _log, db) => {
      try {
        for (const behaviour of this.deps.behaviours)
          values = (await behaviour.beforeInsert?.(values, actor, db)) ?? values;
      } catch (error) {
        if (error instanceof HttpError && error.statusCode !== 422) throw error;
        throw new HttpError(422, "validation", `${path}: ${(error as Error).message}`);
      }
      const record = await repo.insert({ ...values, parent_id: parentId, position }, actor);
      const id = await this.internalId(record.uuid, db, false, actor);
      if (id === undefined) throw new HttpError(500, "internal", "Could not find the saved line.");
      for (const config of this.deps.lines ?? []) {
        const rows = split.lines[config.field];
        if (rows) await this.syncLines(config, id, rows, actor);
      }
      await this.afterSave(record, actor);
      return this.addVersion(await this.attachLines(record, id, db));
    });
  }

  /** Updates one child, including its nested child arrays, in the parent's transaction. */
  async updateLine(
    inputUuid: string,
    input: unknown,
    parentId: number,
    position: number,
    actor: Actor,
    path: string,
  ): Promise<Values> {
    this.requireLineModule();
    const raw = { ...(input as Values) };
    delete raw.uuid;
    const parsed = this.deps.schema.parse(raw) as Values;
    const split = this.splitLines(parsed);
    let values = split.record;
    try {
      for (const behaviour of this.deps.behaviours)
        values = (await behaviour.beforeUpdate?.(values, actor)) ?? values;
      values = await this.beforeUpdate(inputUuid, values, actor);
    } catch (error) {
      throw new HttpError(422, "validation", `${path}: ${(error as Error).message}`);
    }
    return this.inTransaction(actor, async (repo, _log, db) => {
      const locked = await repo.lock(inputUuid);
      const id = await this.internalId(inputUuid, db, false, actor);
      const relation = await db
        .selectFrom(repo.table)
        .select("parent_id")
        .where("uuid", "=", inputUuid)
        .executeTakeFirst();
      if (!locked || id === undefined || Number(relation?.parent_id) !== parentId)
        throw new HttpError(422, "validation", `${path}.uuid does not belong to this parent.`);
      const lineValues = { ...values, parent_id: parentId, position };
      const normalized = this.normalizeLine(locked);
      const changed =
        Number((locked as Values).position) !== position ||
        Object.entries(values).some(
          ([key, value]) => JSON.stringify((normalized as Values)[key]) !== JSON.stringify(value),
        );
      const record = changed
        ? ((await repo.update(inputUuid, lineValues, actor)) as T)
        : ((await repo.find(inputUuid)) as T);
      for (const config of this.deps.lines ?? []) {
        const rows = split.lines[config.field];
        if (rows) await this.syncLines(config, id, rows, actor);
      }
      await this.afterSave(record, actor);
      return this.addVersion(await this.attachLines(record, id, db));
    });
  }

  /** Soft deletes a child and all of its active descendants. */
  async deleteLine(uuid: string, parentId: number, actor: Actor): Promise<void> {
    this.requireLineModule();
    await this.beforeDelete(uuid, actor);
    await this.inTransaction(actor, async (repo, _log, db) => {
      const relation = await db
        .selectFrom(repo.table)
        .select(["id", "parent_id"])
        .where("uuid", "=", uuid)
        .where("deleted_at", "is", null)
        .forUpdate()
        .executeTakeFirst();
      if (!relation || Number(relation.parent_id) !== parentId) return;
      const id = Number(relation.id);
      for (const config of this.deps.lines ?? [])
        await this.lineService(config).deleteLinesForParent(id, actor);
      await repo.softDelete(uuid, actor);
    });
  }

  /** Soft deletes all active children and descendants of a parent. */
  async deleteLinesForParent(parentId: number, actor: Actor): Promise<void> {
    this.requireLineModule();
    const rows = await this.db
      .selectFrom(this.repo.table)
      .select("uuid")
      .where("parent_id", "=", parentId)
      .where("deleted_at", "is", null)
      .execute();
    for (const row of rows) await this.deleteLine(String(row.uuid), parentId, actor);
  }

  /** Restores the exact active line set held in a parent history snapshot. */
  protected async restoreLines(
    config: ModuleLine,
    parentId: number,
    rows: unknown[],
    actor: Actor,
    db: MigrationDb = this.db,
  ) {
    const service = this.lineService(config, db);
    const active = await db
      .selectFrom(service.storageTable)
      .select("uuid")
      .where("parent_id", "=", parentId)
      .where("deleted_at", "is", null)
      .execute();
    const all = await db
      .selectFrom(service.storageTable)
      .select(["uuid", "deleted_at"])
      .where("parent_id", "=", parentId)
      .execute();
    const byUuid = new Map(all.map((row) => [String(row.uuid), row]));
    const kept = new Set<string>();
    for (const [position, value] of rows.entries()) {
      const line = value as Values;
      const uuid = String(line.uuid ?? "");
      const existing = byUuid.get(uuid);
      if (!existing) {
        await service.createLine(line, parentId, position, actor, `${config.field}[${position}]`);
        continue;
      }
      kept.add(uuid);
      await service.restoreLineSnapshot(uuid, line, parentId, position, actor);
    }
    for (const row of active)
      if (!kept.has(String(row.uuid))) await service.deleteLine(String(row.uuid), parentId, actor);
  }

  async restoreLineSnapshot(
    uuid: string,
    input: Values,
    parentId: number,
    position: number,
    actor: Actor,
  ) {
    this.requireLineModule();
    const fields = new Set(Object.keys(this.deps.schema.shape));
    const raw = Object.fromEntries(Object.entries(input).filter(([key]) => fields.has(key)));
    delete raw.uuid;
    const split = this.splitLines(raw);
    const id = await this.internalId(uuid, this.db, true);
    if (id === undefined) return;
    const values = { ...split.record, parent_id: parentId, position };
    const deleted = await this.db
      .selectFrom(this.repo.table)
      .select("deleted_at")
      .where("uuid", "=", uuid)
      .executeTakeFirst();
    if (deleted?.deleted_at) await this.repo.restore(uuid, values, actor);
    else await this.repo.update(uuid, values, actor);
    for (const config of this.deps.lines ?? []) {
      const rows = split.lines[config.field];
      if (rows) await this.restoreLines(config, id, rows, actor);
    }
  }

  // ---------------------------------------------------------------- hooks: override in the module service

  /** Change or check values before a new record is saved. */
  protected async beforeCreate(values: Values, _actor: Actor): Promise<Values> {
    return values;
  }

  /** Change or check values before a record is changed (only the sent fields are in `values`). */
  protected async beforeUpdate(_uuid: string, values: Values, _actor: Actor): Promise<Values> {
    return values;
  }

  /** Stop a delete by throwing an HttpError (e.g. "still used by invoices"). */
  protected async beforeDelete(_uuid: string, _actor: Actor): Promise<void> {}

  /** After create or update, inside the same transaction. */
  protected async afterSave(_record: T, _actor: Actor): Promise<void> {}

  // ---------------------------------------------------------------- internals

  protected notFound() {
    return new HttpError(404, "not-found", `${this.deps.label} not found.`);
  }

  /** Runs work in one transaction; `log` writes the history line inside the same transaction. */
  protected inTransaction<R>(
    actor: Actor,
    work: (
      repo: Repository<T>,
      log: (
        action: "create" | "update" | "delete" | "restore",
        uuid: string,
        before: unknown,
        after: unknown,
      ) => Promise<void>,
      db: Database,
    ) => Promise<R>,
  ): Promise<R> {
    const run = async (trx: MigrationDb) => {
      const repo = this.repoFor(actor).withDb(trx);
      const log = async (
        action: "create" | "update" | "delete" | "restore",
        uuid: string,
        before: unknown,
        after: unknown,
      ) => {
        await this.deps.activity?.record(trx, {
          table: repo.name,
          record_uuid: uuid,
          action,
          before,
          after,
          actor,
        });
      };
      return work(repo, log, trx as Database);
    };
    // Short READ COMMITTED transaction, retried on deadlock; joins an open one (e.g. a seed in its migration).
    return inTransaction(this.deps.db, run);
  }
}
