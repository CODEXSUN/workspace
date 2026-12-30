import type {
  ActivityAction,
  ActivityEntry,
  BaseRecord,
  ListQuery,
  ListResult,
  ScrollResult,
} from "@codexsun/contracts";
import type { FastifyRequest } from "fastify";
import type { MigrationDb } from "../database/connection.ts";

/** Who is doing something. Set on every request by the platform's permission check. */
export type Actor = {
  uuid: string;
  name: string;
  role: string;
  ip?: string;
  permissions?: string[];
  firmId?: number;
};

/** The system itself (seeds, jobs). Its changes are recorded with by = null. */
export const SYSTEM: Actor = { uuid: "", name: "system", role: "sa" };

/** Data access for one table. */
export interface IRepository<T extends BaseRecord> {
  /** Plain table name ("orders"), as kept in history. */
  readonly name: string;
  /** Real table name with the app prefix ("tl_orders"). */
  readonly table: string;
  list(query: ListQuery): Promise<ListResult<T>>;
  scroll(query: ListQuery): Promise<ScrollResult<T>>;
  find(uuid: string): Promise<T | undefined>;
  findWithDeleted(uuid: string): Promise<(T & { deleted_at: string | null }) | undefined>;
  insert(values: Record<string, unknown>, actor: Actor): Promise<T>;
  update(uuid: string, values: Record<string, unknown>, actor: Actor): Promise<T | undefined>;
  softDelete(uuid: string, actor: Actor): Promise<boolean>;
  hardDelete(uuid: string): Promise<boolean>;
  restore(uuid: string, values: Record<string, unknown>, actor: Actor): Promise<T | undefined>;
}

/** Business layer for one module. Every change is checked, saved and written to history in one transaction. */
export interface IService<T extends BaseRecord> {
  list(query: ListQuery, actor?: Actor): Promise<ListResult<T>>;
  scroll(query: ListQuery, actor?: Actor): Promise<ScrollResult<T>>;
  get(uuid: string, actor?: Actor): Promise<T>;
  create(input: unknown, actor: Actor): Promise<T>;
  update(uuid: string, input: unknown, actor: Actor): Promise<T>;
  delete(uuid: string, actor: Actor): Promise<void>;
  suspend(uuid: string, actor: Actor): Promise<T>;
  /** Brings back a deleted record, or (with `version`) the record as it was before that history entry. */
  restore(uuid: string, actor: Actor, version?: string): Promise<T>;
  history(uuid: string, actor?: Actor): Promise<ActivityEntry[]>;
}

/** Writes and reads history (cx_activity). The platform provides it. */
export interface IActivityLog {
  record(
    db: MigrationDb,
    entry: {
      table: string;
      record_uuid: string;
      action: ActivityAction;
      before: unknown;
      after: unknown;
      actor: Actor;
    },
  ): Promise<void>;
  history(
    db: MigrationDb,
    table: string,
    recordUuid: string,
    firmId?: number,
  ): Promise<ActivityEntry[]>;
  /** The full record as it was before the given history entry. */
  snapshot(
    db: MigrationDb,
    table: string,
    recordUuid: string,
    version: string,
    firmId?: number,
  ): Promise<Record<string, unknown> | undefined>;
}

/**
 * Reusable piece of logic a module switches on in one line (the Laravel "trait" idea, as plain objects).
 * Each hook gets the values and returns the (possibly changed) values.
 */
export interface IBehaviour {
  readonly name: string;
  beforeCreate?(values: Record<string, unknown>, actor: Actor): Promise<Record<string, unknown>>;
  beforeUpdate?(values: Record<string, unknown>, actor: Actor): Promise<Record<string, unknown>>;
  /** Transaction-only insert hook for atomic counters and other database-backed generated fields. */
  beforeInsert?(
    values: Record<string, unknown>,
    actor: Actor,
    db: MigrationDb,
  ): Promise<Record<string, unknown>>;
}

/** What the platform gives every module when it registers. */
export interface IModuleContext {
  db: import("../database/connection.ts").Database;
  activity: IActivityLog;
  /** Plain table names whose shared module path enforces the active firm. */
  firmScopedTables: Set<string>;
  /** Fastify pre-handler: lets the request through only with this permission, and sets request.actor. */
  can(
    permission: string,
    options?: { firmScoped?: boolean; firmRequiredIfMember?: boolean },
  ): (request: FastifyRequest) => Promise<void>;
  /** Adds permissions to the catalogue (admins get them; users only when granted). */
  addPermissions(keys: string[]): void;
  /** Records first-run role grants for module permissions. */
  addRoleDefaults(defaults: Record<string, string[]>, scope?: string[]): void;
}

declare module "fastify" {
  interface FastifyRequest {
    /** Set by IModuleContext.can(): who is calling. */
    actor?: Actor;
  }
}
