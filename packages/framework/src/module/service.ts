import type {
  ActivityEntry,
  BaseRecord,
  ListQuery,
  ListResult,
  ScrollResult,
} from "@codexsun/contracts";
import type { z } from "zod";
import type { Actor, IActivityLog, IBehaviour, IService } from "../contracts/index.ts";
import type { Database, MigrationDb } from "../database/connection.ts";
import { inTransaction } from "../database/transaction.ts";
import { HttpError } from "../http/errors.ts";
import type { Repository } from "./repository.ts";

type Values = Record<string, unknown>;

/** Everything a service needs. defineModule() builds it; a module never does. */
export type ServiceDeps<T extends BaseRecord> = {
  db: Database;
  repo: Repository<T>;
  schema: z.ZodObject;
  label: string;
  behaviours: IBehaviour[];
  /** History writer. Missing only for seeds (no history for sample data). */
  activity?: IActivityLog;
};

/** Fields that are never copied back on restore (the record's identity and the common fields). */
const NOT_RESTORED = new Set(["uuid", "created_by", "updated_by", "created_at", "updated_at"]);

/**
 * Business layer of one module. The base does everything common:
 * validate (shared schema) → behaviours → your hook → save → history, all in one transaction.
 * A module service only overrides the hooks it needs (beforeCreate, beforeUpdate, beforeDelete, afterSave).
 */
export class Service<T extends BaseRecord> implements IService<T> {
  protected readonly deps: ServiceDeps<T>;

  constructor(deps: ServiceDeps<T>) {
    this.deps = deps;
  }

  /** The module's repository (its own class when the module has one). */
  protected get repo(): Repository<T> {
    return this.deps.repo;
  }

  /** The database, for any query (Kysely: this.db.selectFrom(...), or sql`...`). */
  protected get db(): Database {
    return this.deps.db;
  }

  list(query: ListQuery): Promise<ListResult<T>> {
    return this.deps.repo.list(query);
  }

  scroll(query: ListQuery): Promise<ScrollResult<T>> {
    return this.deps.repo.scroll(query);
  }

  async get(uuid: string): Promise<T> {
    const record = await this.deps.repo.find(uuid);
    if (!record) throw this.notFound();
    return record;
  }

  async create(input: unknown, actor: Actor): Promise<T> {
    let values = this.deps.schema.parse(input) as Values;
    for (const behaviour of this.deps.behaviours)
      values = (await behaviour.beforeCreate?.(values, actor)) ?? values;
    values = await this.beforeCreate(values, actor);

    return this.inTransaction(actor, async (repo, log, db) => {
      for (const behaviour of this.deps.behaviours)
        values = (await behaviour.beforeInsert?.(values, actor, db)) ?? values;
      const record = await repo.insert(values, actor);
      await log("create", record.uuid, null, record);
      await this.afterSave(record, actor);
      return record;
    });
  }

  async update(uuid: string, input: unknown, actor: Actor): Promise<T> {
    // Only the fields that were sent change (schema defaults must not overwrite fields that were left out).
    const sent = new Set(Object.keys((input ?? {}) as Values));
    const parsed = this.deps.schema.partial().parse(input) as Values;
    let values = Object.fromEntries(Object.entries(parsed).filter(([key]) => sent.has(key)));
    for (const behaviour of this.deps.behaviours)
      values = (await behaviour.beforeUpdate?.(values, actor)) ?? values;
    values = await this.beforeUpdate(uuid, values, actor);

    return this.inTransaction(actor, async (repo, log) => {
      const locked = await repo.lock(uuid);
      if (!locked) throw this.notFound();
      const { deleted_at: _deleted, ...before } = locked;
      const record = (await repo.update(uuid, values, actor)) as T;
      await log("update", uuid, before, record);
      await this.afterSave(record, actor);
      return record;
    });
  }

  async delete(uuid: string, actor: Actor): Promise<void> {
    await this.beforeDelete(uuid, actor);
    await this.inTransaction(actor, async (repo, log) => {
      const locked = await repo.lock(uuid);
      if (!locked || !(await repo.softDelete(uuid, actor))) throw this.notFound();
      const { deleted_at: _deleted, ...before } = locked;
      await log("delete", uuid, before, null);
    });
  }

  async restore(uuid: string, actor: Actor, version?: string): Promise<T> {
    return this.inTransaction(actor, async (repo, log, db) => {
      const current = await repo.lock(uuid, true);
      if (!current) throw this.notFound();
      let values: Values = {};
      if (version) {
        const snapshot = await this.deps.activity?.snapshot(db, repo.name, uuid, version);
        if (!snapshot)
          throw new HttpError(404, "not-found", "That version was not found in the history.");
        values = Object.fromEntries(
          Object.entries(snapshot).filter(([key]) => !NOT_RESTORED.has(key)),
        );
      } else if (!current.deleted_at) {
        throw new HttpError(
          409,
          "conflict",
          `${this.deps.label} is not deleted. Pick a version to roll back to.`,
        );
      }
      const { deleted_at: _deleted, ...before } = current;
      const record = (await repo.restore(uuid, values, actor)) as T;
      await log("restore", uuid, before, record);
      return record;
    });
  }

  async history(uuid: string): Promise<ActivityEntry[]> {
    if (!this.deps.activity) return [];
    return this.deps.activity.history(this.deps.db, this.deps.repo.name, uuid);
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

  private notFound() {
    return new HttpError(404, "not-found", `${this.deps.label} not found.`);
  }

  /** Runs work in one transaction; `log` writes the history line inside the same transaction. */
  private inTransaction<R>(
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
      const repo = this.deps.repo.withDb(trx);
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
