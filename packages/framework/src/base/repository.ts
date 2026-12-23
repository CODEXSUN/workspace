import { randomUUID } from "node:crypto";
import { type Database, sql } from "../database.ts";
import { HttpError } from "../errors.ts";

export type ListQuery = {
  page?: number;
  perPage?: number;
  search?: string;
  sort?: string;
  order?: "asc" | "desc";
};
export type ListResult<T> = { items: T[]; total: number; page: number; per_page: number };
type Row = Record<string, unknown>;

/** Hidden columns never leave the repository (id is internal; uuid is the public key; hashes stay on the server). */
const HIDDEN = new Set(["id", "deleted_at", "password_hash"]);

/** A unique key clash (e.g. same email twice) is the caller's mistake: 409, not a server error. */
async function unique<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if ((error as { code?: string }).code === "ER_DUP_ENTRY")
      throw new HttpError(409, "conflict", "A record with the same value already exists.");
    throw error;
  }
}
const clean = <T>(row: Row): T =>
  Object.fromEntries(Object.entries(row).filter(([key]) => !HIDDEN.has(key))) as T;

/**
 * CRUD for one table: paging, search, sort, uuid lookup, soft delete. A module repository is usually just
 * `new BaseRepository(db, "texlabs_samples", { searchable: ["name", "code"] })`.
 */
export class BaseRepository<T extends { uuid: string }> {
  protected readonly db: Database;
  readonly table: string;
  protected readonly options: { searchable?: string[]; sortable?: string[] };

  constructor(
    db: Database,
    table: string,
    options: { searchable?: string[]; sortable?: string[] } = {},
  ) {
    this.db = db;
    this.table = table;
    this.options = options;
  }

  async list(query: ListQuery = {}): Promise<ListResult<T>> {
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const perPage = Math.min(500, Math.max(1, Math.floor(query.perPage ?? 100)));
    const search = query.search?.trim();
    const searchable = this.options.searchable ?? [];
    let base = this.db.selectFrom(this.table).where("deleted_at", "is", null);
    if (search && searchable.length) {
      base = base.where((eb) =>
        eb.or(searchable.map((column) => eb(column, "like", `%${search}%`))),
      );
    }
    const sortable = new Set([
      ...(this.options.sortable ?? searchable),
      "created_at",
      "updated_at",
    ]);
    const sort = query.sort && sortable.has(query.sort) ? query.sort : "id";
    const [{ total }] = (await base.select(sql<number>`count(*)`.as("total")).execute()) as Array<{
      total: number;
    }>;
    const rows = await base
      .selectAll()
      .orderBy(sort, query.order === "asc" ? "asc" : "desc")
      .limit(perPage)
      .offset((page - 1) * perPage)
      .execute();
    return {
      items: rows.map((row) => clean<T>(row)),
      total: Number(total),
      page,
      per_page: perPage,
    };
  }

  async findByUuid(uuid: string): Promise<T | undefined> {
    const row = await this.db
      .selectFrom(this.table)
      .selectAll()
      .where("uuid", "=", uuid)
      .where("deleted_at", "is", null)
      .executeTakeFirst();
    return row ? clean<T>(row) : undefined;
  }

  async create(values: Partial<Omit<T, "uuid">>): Promise<T> {
    const uuid = randomUUID();
    await unique(() =>
      this.db
        .insertInto(this.table)
        .values({ ...values, uuid })
        .execute(),
    );
    return (await this.findByUuid(uuid)) as T;
  }

  async update(uuid: string, values: Partial<Omit<T, "uuid">>): Promise<T | undefined> {
    const result = await unique(() =>
      this.db
        .updateTable(this.table)
        .set({ ...values, updated_at: sql`CURRENT_TIMESTAMP` })
        .where("uuid", "=", uuid)
        .where("deleted_at", "is", null)
        .executeTakeFirst(),
    );
    return Number(result.numUpdatedRows) ? this.findByUuid(uuid) : undefined;
  }

  /** Soft delete: the row stays for audit and can be restored. */
  async delete(uuid: string): Promise<boolean> {
    const result = await this.db
      .updateTable(this.table)
      .set({ deleted_at: sql`CURRENT_TIMESTAMP` })
      .where("uuid", "=", uuid)
      .where("deleted_at", "is", null)
      .executeTakeFirst();
    return Number(result.numUpdatedRows) > 0;
  }
}
