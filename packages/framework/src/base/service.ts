import type { z } from "zod";
import { HttpError } from "../errors.ts";
import type { BaseRepository, ListQuery, ListResult } from "./repository.ts";

/**
 * Business layer for one module: validates input with the shared schema, then calls the repository.
 * Put rules in the hooks (beforeCreate / beforeUpdate / afterCreate …); the rest is done for you.
 */
export class BaseService<T extends { uuid: string }, Input extends Record<string, unknown>> {
  protected readonly repo: BaseRepository<T>;
  protected readonly schema: z.ZodType<Input>;
  readonly label: string;

  constructor(repo: BaseRepository<T>, schema: z.ZodType<Input>, label = "Record") {
    this.repo = repo;
    this.schema = schema;
    this.label = label;
  }

  list(query: ListQuery): Promise<ListResult<T>> {
    return this.repo.list(query);
  }

  async get(uuid: string): Promise<T> {
    const record = await this.repo.findByUuid(uuid);
    if (!record) throw new HttpError(404, "not-found", `${this.label} not found.`);
    return record;
  }

  async create(input: unknown): Promise<T> {
    const values = await this.beforeCreate(this.schema.parse(input));
    const record = await this.repo.create(values as Partial<Omit<T, "uuid">>);
    await this.afterCreate(record);
    return record;
  }

  async update(uuid: string, input: unknown): Promise<T> {
    const partial = (
      this.schema as unknown as { partial: () => z.ZodType<Partial<Input>> }
    ).partial();
    // Only the fields sent are changed (schema defaults must not overwrite fields that were left out).
    const sent = new Set(Object.keys((input ?? {}) as Record<string, unknown>));
    const parsed = Object.fromEntries(
      Object.entries(partial.parse(input) as Record<string, unknown>).filter(([key]) =>
        sent.has(key),
      ),
    ) as Partial<Input>;
    const values = await this.beforeUpdate(uuid, parsed);
    const record = await this.repo.update(uuid, values as Partial<Omit<T, "uuid">>);
    if (!record) throw new HttpError(404, "not-found", `${this.label} not found.`);
    await this.afterUpdate(record);
    return record;
  }

  async delete(uuid: string): Promise<void> {
    await this.beforeDelete(uuid);
    if (!(await this.repo.delete(uuid)))
      throw new HttpError(404, "not-found", `${this.label} not found.`);
  }

  // Hooks: override in the module service. Return the (possibly changed) values.
  protected async beforeCreate(values: Input): Promise<Input> {
    return values;
  }
  protected async afterCreate(_record: T): Promise<void> {}
  protected async beforeUpdate(_uuid: string, values: Partial<Input>): Promise<Partial<Input>> {
    return values;
  }
  protected async afterUpdate(_record: T): Promise<void> {}
  protected async beforeDelete(_uuid: string): Promise<void> {}
}
