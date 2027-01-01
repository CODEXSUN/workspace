import type { BaseRecord, ListQuery, ListResult, ScrollResult } from "@codexsun/contracts";
import type { Actor, IRepository } from "../contracts/index.ts";
import { type MigrationDb, sql } from "../database/connection.ts";
import { physicalTable } from "../database/prefix.ts";
import { uid } from "../database/uid.ts";
import { HttpError } from "../http/errors.ts";

type Row = Record<string, unknown>;

/** Columns that never leave the server: internal id, soft-delete marker, password hashes. */
const HIDDEN = new Set(["id", "parent_id", "deleted_at", "password_hash", "firm_id"]);

/**
 * Columns MariaDB fills itself for unique fields: `code_unique_digest`, and `code_live` next to `code`.
 * They never leave the server and can never be written (error 1906).
 */
const isGenerated = (key: string, row: Row) =>
  key.endsWith("_unique_digest") ||
  /_firm_live$/u.test(key) ||
  (key.endsWith("_live") && key.slice(0, -"_live".length) in row);

/** A database row → the record the API returns. */
function toRecord<T>(row: Row): T {
  const record: Row = {};
  for (const [key, value] of Object.entries(row)) {
    if (HIDDEN.has(key) || isGenerated(key, row)) continue;
    record[key] = key === "is_active" ? Boolean(value) : value;
  }
  return record as T;
}

/** Cursor = the last id seen, base64url: opaque to callers, cheap to read back. */
const encodeCursor = (id: number) => Buffer.from(String(id)).toString("base64url");
function decodeCursor(cursor: string): number {
  const id = Number(Buffer.from(cursor, "base64url").toString());
  if (!Number.isInteger(id) || id < 1)
    throw new HttpError(422, "invalid", "That cursor is not valid.");
  return id;
}

const isDuplicate = (error: unknown) => (error as { code?: string }).code === "ER_DUP_ENTRY";
const isUuidClash = (error: unknown) =>
  isDuplicate(error) && String((error as Error).message).includes("uuid");
const duplicateColumn = (error: unknown) =>
  String((error as Error).message).match(
    /for key ['`"](?:[^.'`"]+\.)?uq_([a-z0-9_]+)['`"]$/iu,
  )?.[1];
const labelForColumn = (key: string | undefined) =>
  key?.replaceAll("_", " ").replace(/\b\w/gu, (letter) => letter.toUpperCase());
const duplicateLabel = (error: unknown) => {
  const key = duplicateColumn(error);
  return labelForColumn(key);
};
const duplicateMessage = (error: unknown) => {
  const key = duplicateColumn(error);
  const match = key?.match(/^([a-z0-9_]+)_in_([a-z0-9_]+)$/u);
  if (!match) {
    const label = labelForColumn(key);
    return label
      ? `This ${label} is already used.`
      : "A record with the same value already exists.";
  }
  const field = (match[1] ?? "value").replaceAll("_", " ");
  const parent = (match[2] ?? "parent").replaceAll("_", " ");
  return `This ${field} is already used in this ${parent}.`;
};

/**
 * Data access for one table: paging, search, sort, active filter, soft delete and restore.
 * Fills the common fields (uuid, created_by, updated_by, timestamps) itself; a module never sets them.
 */
export class Repository<T extends BaseRecord> implements IRepository<T> {
  jsonFields = new Set<string>();
  /** Plain name of the table ("orders"): used in history, never changes with the prefix. */
  readonly name: string;
  /** Real table name with the app prefix ("tl_orders"): use it in your own queries. */
  readonly table: string;
  protected readonly db: MigrationDb;
  protected readonly searchable: string[];
  private firmId?: number;

  constructor(db: MigrationDb, name: string, searchable: string[] = []) {
    this.db = db;
    this.name = name;
    this.table = physicalTable(name);
    this.searchable = searchable;
  }

  /** A database row → the record the API returns (hides id, deleted_at, password hashes). Use it in your own queries. */
  protected toRecord(row: Row): T {
    const parsed = { ...row };
    for (const key of this.jsonFields) {
      if (typeof parsed[key] === "string") parsed[key] = JSON.parse(String(parsed[key]));
      if (parsed[key] == null) parsed[key] = [];
    }
    return toRecord<T>(parsed);
  }

  private stored(values: Row): Row {
    return Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        key,
        this.jsonFields.has(key) && value != null ? JSON.stringify(value) : value,
      ]),
    );
  }

  /** A request-local repository view. The base module repository stays immutable between requests. */
  withFirm(firmId: number): this {
    const repo = this.withDb(this.db);
    repo.firmId = firmId;
    return repo;
  }

  /** Live rows with the list filters (active, search) applied. Shared by list and scroll. */
  protected filtered(query: ListQuery) {
    const search = query.search?.trim();
    let rows = this.db.selectFrom(this.table).where("deleted_at", "is", null);
    if (this.firmId !== undefined) rows = rows.where("firm_id", "=", this.firmId);
    if (query.active === "active") rows = rows.where("is_active", "=", true);
    if (query.active === "inactive") rows = rows.where("is_active", "=", false);
    const filters = Object.entries(query.filters ?? {}).filter(
      ([field, value]) =>
        value !== "" &&
        (field === "is_active" ||
          this.searchable.includes(field) ||
          (field === "state_id" && (this.table === "city" || this.table === "pincode"))),
    );
    if ((search && this.searchable.length) || filters.length)
      rows = rows.where((eb) => {
        const conditions = [];
        if (search && this.searchable.length)
          conditions.push(
            eb.or(
              this.searchable.map((column) =>
                eb(column, "like", `%${search.replace(/[\\%_]/gu, "\\$&")}%`),
              ),
            ),
          );
        for (const [field, value] of filters) {
          if (field === "is_active") {
            conditions.push(eb(field, "=", value === "true" || value === "1"));
          } else if (field === "state_id" && this.table === "city") {
            conditions.push(
              eb(
                "district_id",
                "in",
                this.db
                  .selectFrom("district")
                  .select("uuid")
                  .where("state_id", "=", value)
                  .where("deleted_at", "is", null),
              ),
            );
          } else if (field === "state_id" && this.table === "pincode") {
            conditions.push(
              eb(
                "city_id",
                "in",
                this.db
                  .selectFrom("city")
                  .select("uuid")
                  .where(
                    "district_id",
                    "in",
                    this.db
                      .selectFrom("district")
                      .select("uuid")
                      .where("state_id", "=", value)
                      .where("deleted_at", "is", null),
                  )
                  .where("deleted_at", "is", null),
              ),
            );
          } else if (field.endsWith("_id")) conditions.push(eb(field, "=", value));
          else conditions.push(eb(field, "like", `%${value.replace(/[\\%_]/gu, "\\$&")}%`));
        }
        const matching = eb.and(conditions);
        return query.reserved_default && query.active !== "inactive"
          ? eb.or([eb("uuid", "=", "default1"), matching])
          : matching;
      });
    return rows;
  }

  /** The same repository working inside a transaction. */
  withDb(db: MigrationDb): this {
    // Same class as this one, so a module's own repository (with its own queries) keeps working in transactions.
    const Own = this.constructor as new (
      db: MigrationDb,
      name: string,
      searchable: string[],
    ) => this;
    const repo = new Own(db, this.name, this.searchable);
    repo.jsonFields = this.jsonFields;
    repo.firmId = this.firmId;
    return repo;
  }

  async list(query: ListQuery = {}): Promise<ListResult<T>> {
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const perPage = Math.min(500, Math.max(1, Math.floor(query.per_page ?? 100)));

    const rows = this.filtered(query);

    const sortable = new Set([
      ...this.searchable,
      ...(this.table === "city" || this.table === "pincode" ? ["state_id"] : []),
      "created_at",
      "updated_at",
      "is_active",
    ]);
    const sort = query.sort && sortable.has(query.sort) ? query.sort : "id";
    const [{ total }] = (await rows.select(sql<number>`count(*)`.as("total")).execute()) as Array<{
      total: number;
    }>;
    let itemsQuery = rows.selectAll();
    if (query.reserved_default && query.active !== "inactive")
      itemsQuery = itemsQuery.orderBy(
        sql`CASE WHEN uuid = 'default1' THEN 0 ELSE 1 END`,
        "asc",
      );
    const direction = query.order === "asc" ? "asc" : "desc";
    if (query.numeric_sort && sort === "name")
      itemsQuery = itemsQuery.orderBy(sql`CAST(name AS UNSIGNED)`, direction);
    else if (sort === "state_id" && this.table === "city")
      itemsQuery = itemsQuery.orderBy(
        sql`(SELECT s.name FROM district d JOIN state s ON s.uuid = d.state_id WHERE d.uuid = city.district_id LIMIT 1)`,
        direction,
      );
    else if (sort === "state_id" && this.table === "pincode")
      itemsQuery = itemsQuery.orderBy(
        sql`(SELECT s.name FROM city c JOIN district d ON d.uuid = c.district_id JOIN state s ON s.uuid = d.state_id WHERE c.uuid = pincode.city_id LIMIT 1)`,
        direction,
      );
    else itemsQuery = itemsQuery.orderBy(sort, direction);
    if (sort !== "id") itemsQuery = itemsQuery.orderBy("id", "asc");
    const items = await itemsQuery
      .limit(perPage)
      .offset((page - 1) * perPage)
      .execute();

    return {
      items: items.map((row) => this.toRecord(row)),
      total: Number(total),
      page,
      per_page: perPage,
    };
  }

  /**
   * Cursor paging: the same filters as list, but keyed on the internal id, so page 10 000 is as fast as page 1
   * and nothing is counted. The cursor is opaque to callers.
   */
  async scroll(query: ListQuery = {}): Promise<ScrollResult<T>> {
    const perPage = Math.min(500, Math.max(1, Math.floor(query.per_page ?? 100)));
    const after = query.cursor && query.cursor !== "first" ? decodeCursor(query.cursor) : undefined;
    let rows = this.filtered(query);
    if (after !== undefined) rows = rows.where("id", "<", after);
    const found = await rows
      .selectAll()
      .orderBy("id", "desc")
      .limit(perPage + 1)
      .execute();
    const page = found.slice(0, perPage);
    const last = page.at(-1) as Row | undefined;
    return {
      items: page.map((row) => this.toRecord(row)),
      per_page: perPage,
      next_cursor: found.length > perPage && last ? encodeCursor(Number(last.id)) : null,
    };
  }

  /**
   * Locks one row until the transaction ends (SELECT … FOR UPDATE) and returns it. Every write locks its row
   * first, so writers of the same record wait in line (no lost changes, true "before" in the history) and locks
   * are always taken in the same order: the record, then its history line.
   */
  async lock(
    uuid: string,
    withDeleted = false,
  ): Promise<(T & { deleted_at: string | null }) | undefined> {
    let query = this.db.selectFrom(this.table).selectAll().where("uuid", "=", uuid);
    if (this.firmId !== undefined) query = query.where("firm_id", "=", this.firmId);
    if (!withDeleted) query = query.where("deleted_at", "is", null);
    const row = await query.forUpdate().executeTakeFirst();
    if (!row) return undefined;
    return { ...this.toRecord(row), deleted_at: (row.deleted_at as string | null) ?? null };
  }

  async find(uuid: string): Promise<T | undefined> {
    let query = this.db
      .selectFrom(this.table)
      .selectAll()
      .where("uuid", "=", uuid)
      .where("deleted_at", "is", null);
    if (this.firmId !== undefined) query = query.where("firm_id", "=", this.firmId);
    const row = await query.executeTakeFirst();
    return row ? this.toRecord(row) : undefined;
  }

  async findWithDeleted(uuid: string): Promise<(T & { deleted_at: string | null }) | undefined> {
    let query = this.db.selectFrom(this.table).selectAll().where("uuid", "=", uuid);
    if (this.firmId !== undefined) query = query.where("firm_id", "=", this.firmId);
    const row = await query.executeTakeFirst();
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
          .values({
            ...this.stored(values),
            ...(this.firmId === undefined ? {} : { firm_id: this.firmId }),
            uuid,
            created_by: author,
            updated_by: author,
          })
          .execute();
        return (await this.find(uuid)) as T;
      } catch (error) {
        if (isUuidClash(error)) continue; // very rare: make a new code and try again
        if (isDuplicate(error)) {
          throw new HttpError(409, "conflict", duplicateMessage(error));
        }
        throw error;
      }
    }
    throw new HttpError(500, "internal", "Could not make a unique id. Please try again.");
  }

  async update(uuid: string, values: Row, actor: Actor): Promise<T | undefined> {
    try {
      let query = this.db
        .updateTable(this.table)
        .set({
          ...this.stored(values),
          ...(this.firmId === undefined ? {} : { firm_id: this.firmId }),
          updated_by: actor.uuid || null,
          updated_at: sql`CURRENT_TIMESTAMP`,
        })
        .where("uuid", "=", uuid)
        .where("deleted_at", "is", null);
      if (this.firmId !== undefined) query = query.where("firm_id", "=", this.firmId);
      const result = await query.executeTakeFirst();
      return Number(result.numUpdatedRows) ? this.find(uuid) : undefined;
    } catch (error) {
      if (isDuplicate(error)) {
        throw new HttpError(409, "conflict", duplicateMessage(error));
      }
      throw error;
    }
  }

  /** Soft delete: the row stays (history, restore). */
  async softDelete(uuid: string, actor: Actor): Promise<boolean> {
    let query = this.db
      .updateTable(this.table)
      .set({ deleted_at: sql`CURRENT_TIMESTAMP`, updated_by: actor.uuid || null })
      .where("uuid", "=", uuid)
      .where("deleted_at", "is", null);
    if (this.firmId !== undefined) query = query.where("firm_id", "=", this.firmId);
    const result = await query.executeTakeFirst();
    return Number(result.numUpdatedRows) > 0;
  }

  /** Physically removes a record after the service has locked it and written its history snapshot. */
  async hardDelete(uuid: string): Promise<boolean> {
    let query = this.db.deleteFrom(this.table).where("uuid", "=", uuid);
    if (this.firmId !== undefined) query = query.where("firm_id", "=", this.firmId);
    const result = await query.executeTakeFirst();
    return Number(result.numDeletedRows) > 0;
  }

  /** Un-deletes the row and writes `values` (an older version) back. */
  async restore(uuid: string, values: Row, actor: Actor): Promise<T | undefined> {
    // Older history lines still hold the generated columns.
    const writable = Object.fromEntries(
      Object.entries(values).filter(([key]) => !isGenerated(key, values)),
    );
    try {
      let query = this.db
        .updateTable(this.table)
        .set({
          ...this.stored(writable),
          ...(this.firmId === undefined ? {} : { firm_id: this.firmId }),
          deleted_at: null,
          updated_by: actor.uuid || null,
          updated_at: sql`CURRENT_TIMESTAMP`,
        })
        .where("uuid", "=", uuid);
      if (this.firmId !== undefined) query = query.where("firm_id", "=", this.firmId);
      await query.execute();
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      const column = duplicateColumn(error);
      let currentQuery = this.db.selectFrom(this.table).selectAll().where("uuid", "=", uuid);
      if (this.firmId !== undefined) currentQuery = currentQuery.where("firm_id", "=", this.firmId);
      const current = await currentQuery.executeTakeFirst();
      const label = labelForColumn(column) ?? "Value";
      const value = column ? (values[column] ?? current?.[column]) : undefined;
      const detail = value === undefined || value === null ? label : `${label} ${String(value)}`;
      throw new HttpError(409, "conflict", `${detail} is already used by another record.`);
    }
    return this.find(uuid);
  }
}
