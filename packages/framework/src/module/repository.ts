import type { BaseRecord, ListQuery, ListResult } from "@codexsun/contracts";
import type { Actor, IRepository } from "../contracts/index.ts";
import { type MigrationDb, sql } from "../database/connection.ts";
import { uid } from "../database/uid.ts";
import { HttpError } from "../http/errors.ts";

type Row = Record<string, unknown>;

/** Columns that never leave the server: internal id, soft-delete marker, password hashes. */
const HIDDEN = new Set(["id", "deleted_at", "password_hash"]);

/** A database row → the record the API returns. */
function toRecord<T>(row: Row): T {
  const record: Row = {};
  for (const [key, value] of Object.entries(row)) {
    if (HIDDEN.has(key)) continue;
    record[key] = key === "is_active" ? Boolean(value) : value;
  }
  return record as T;
}

const isDuplicate = (error: unknown) => (error as { code?: string }).code === "ER_DUP_ENTRY";
const isUuidClash = (error: unknown) =>
  isDuplicate(error) && String((error as Error).message).includes("uuid");

/**
 * Data access for one table: paging, search, sort, active filter, soft delete and restore.
 * Fills the common fields (uuid, created_by, updated_by, timestamps) itself; a module never sets them.
 */
export class Repository<T extends BaseRecord> implements IRepository<T> {
  readonly table: string;
  protected readonly db: MigrationDb;
  protected readonly searchable: string[];

  constructor(db: MigrationDb, table: string, searchable: string[] = []) {
    this.db = db;
    this.table = table;
    this.searchable = searchable;
  }

  /** A database row → the record the API returns (hides id, deleted_at, password hashes). Use it in your own queries. */
  protected toRecord(row: Row): T {
    return toRecord<T>(row);
  }

  /** The same repository working inside a transaction. */
  withDb(db: MigrationDb): this {
    // Same class as this one, so a module's own repository (with its own queries) keeps working in transactions.
    const Own = this.constructor as new (
      db: MigrationDb,
      table: string,
      searchable: string[],
    ) => this;
    return new Own(db, this.table, this.searchable);
  }

  async list(query: ListQuery = {}): Promise<ListResult<T>> {
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const perPage = Math.min(500, Math.max(1, Math.floor(query.per_page ?? 100)));
    const search = query.search?.trim();

    let rows = this.db.selectFrom(this.table).where("deleted_at", "is", null);
    if (query.active === "active") rows = rows.where("is_active", "=", true);
    if (query.active === "inactive") rows = rows.where("is_active", "=", false);
    if (search && this.searchable.length) {
      rows = rows.where((eb) =>
        eb.or(this.searchable.map((column) => eb(column, "like", `%${search}%`))),
      );
    }

    const sortable = new Set([...this.searchable, "created_at", "updated_at", "is_active"]);
    const sort = query.sort && sortable.has(query.sort) ? query.sort : "id";
    const [{ total }] = (await rows.select(sql<number>`count(*)`.as("total")).execute()) as Array<{
      total: number;
    }>;
    const items = await rows
      .selectAll()
      .orderBy(sort, query.order === "asc" ? "asc" : "desc")
      .limit(perPage)
      .offset((page - 1) * perPage)
      .execute();

    return {
      items: items.map((row) => toRecord<T>(row)),
      total: Number(total),
      page,
      per_page: perPage,
    };
  }

  async find(uuid: string): Promise<T | undefined> {
    const row = await this.db
      .selectFrom(this.table)
      .selectAll()
      .where("uuid", "=", uuid)
      .where("deleted_at", "is", null)
      .executeTakeFirst();
    return row ? toRecord<T>(row) : undefined;
  }

  async findWithDeleted(uuid: string): Promise<(T & { deleted_at: string | null }) | undefined> {
    const row = await this.db
      .selectFrom(this.table)
      .selectAll()
      .where("uuid", "=", uuid)
      .executeTakeFirst();
    if (!row) return undefined;
    return { ...toRecord<T>(row), deleted_at: (row.deleted_at as string | null) ?? null };
  }

  async insert(values: Row, actor: Actor): Promise<T> {
    const author = actor.uuid || null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const uuid = uid();
      try {
        await this.db
          .insertInto(this.table)
          .values({ ...values, uuid, created_by: author, updated_by: author })
          .execute();
        return (await this.find(uuid)) as T;
      } catch (error) {
        if (isUuidClash(error)) continue; // very rare: make a new code and try again
        if (isDuplicate(error))
          throw new HttpError(409, "conflict", "A record with the same value already exists.");
        throw error;
      }
    }
    throw new HttpError(500, "internal", "Could not make a unique id. Please try again.");
  }

  async update(uuid: string, values: Row, actor: Actor): Promise<T | undefined> {
    try {
      const result = await this.db
        .updateTable(this.table)
        .set({ ...values, updated_by: actor.uuid || null, updated_at: sql`CURRENT_TIMESTAMP` })
        .where("uuid", "=", uuid)
        .where("deleted_at", "is", null)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) ? this.find(uuid) : undefined;
    } catch (error) {
      if (isDuplicate(error))
        throw new HttpError(409, "conflict", "A record with the same value already exists.");
      throw error;
    }
  }

  /** Soft delete: the row stays (history, restore). */
  async softDelete(uuid: string, actor: Actor): Promise<boolean> {
    const result = await this.db
      .updateTable(this.table)
      .set({ deleted_at: sql`CURRENT_TIMESTAMP`, updated_by: actor.uuid || null })
      .where("uuid", "=", uuid)
      .where("deleted_at", "is", null)
      .executeTakeFirst();
    return Number(result.numUpdatedRows) > 0;
  }

  /** Un-deletes the row and writes `values` (an older version) back. */
  async restore(uuid: string, values: Row, actor: Actor): Promise<T | undefined> {
    await this.db
      .updateTable(this.table)
      .set({
        ...values,
        deleted_at: null,
        updated_by: actor.uuid || null,
        updated_at: sql`CURRENT_TIMESTAMP`,
      })
      .where("uuid", "=", uuid)
      .execute();
    return this.find(uuid);
  }
}
