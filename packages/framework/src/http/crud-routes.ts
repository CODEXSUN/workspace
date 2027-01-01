import type { Action } from "@codexsun/contracts";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Actor, IService } from "../contracts/index.ts";
import { HttpError } from "./errors.ts";

export type CrudRoutesOptions = {
  /** e.g. "/api/users" (module plural). */
  path: string;
  /** OpenAPI tag, e.g. "users". */
  tag: string;
  service: IService<never>;
  schema: z.ZodObject;
  /** Register CSV export only for modules that explicitly enable it. */
  exportEnabled?: boolean;
  /** Register the explicit suspend action only for modules with a delete policy. */
  suspendEnabled?: boolean;
  /** Permission check for one action of this module (from the platform). */
  can: (action: Action) => (request: FastifyRequest) => Promise<void>;
};

const ListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  per_page: z.coerce.number().int().min(1).max(500).optional(),
  search: z.string().max(200).optional(),
  sort: z.string().max(64).optional(),
  order: z.enum(["asc", "desc"]).optional(),
  active: z.enum(["all", "active", "inactive"]).optional(),
  cursor: z.string().max(64).optional(),
}).catchall(z.string().max(200));

function listQueryOf(input: unknown) {
  const {
    page,
    per_page,
    search,
    sort,
    order,
    active,
    cursor,
    ...extra
  } = ListQuerySchema.parse(input);
  const filters = Object.fromEntries(
    Object.entries(extra)
      .filter(([key, value]) => key.startsWith("filter_") && value.trim())
      .map(([key, value]) => [key.slice("filter_".length), value]),
  );
  return {
    page,
    per_page,
    search,
    sort,
    order,
    active,
    cursor,
    ...(Object.keys(filters).length ? { filters } : {}),
  };
}
const RestoreBody = z.object({ version: z.string().max(8).optional() }).default({});

const uuidOf = (request: FastifyRequest) => (request.params as { uuid: string }).uuid;
/** Who is calling (set by the permission check). 401 when nobody is signed in. */
export const actorOf = (request: FastifyRequest): Actor => {
  if (!request.actor) throw new HttpError(401, "signed-out", "Please sign in.");
  return request.actor;
};

/**
 * The 7 routes of every module, each behind its own permission, with OpenAPI docs:
 * list · get · create · update · delete · history · restore
 */
export function registerCrudRoutes(
  app: FastifyInstance,
  {
    path,
    tag,
    service,
    schema,
    can,
    exportEnabled = false,
    suspendEnabled = false,
  }: CrudRoutesOptions,
): void {
  // Body schema is for the API docs only; validation is done once, by the shared zod schema in the service.
  const { $schema: _dialect, ...body } = z.toJSONSchema(schema, {
    io: "input",
    unrepresentable: "any",
    target: "draft-7",
  }) as Record<string, unknown>;
  const docsOnly = { validatorCompiler: () => (data: unknown) => ({ value: data }) };
  const doc = (summary: string, extra: Record<string, unknown> = {}) => ({
    schema: { tags: [tag], summary, ...extra },
  });

  // ?cursor=first (then next_cursor) switches to cursor paging for very large tables: no count, same speed on every page.
  app.get(path, { preHandler: can("view"), ...doc(`List ${tag}`) }, async (request) => {
    const query = listQueryOf(request.query);
    const actor = actorOf(request);
    return query.cursor ? service.scroll(query, actor) : service.list(query, actor);
  });

  if (exportEnabled)
    app.get(
      `${path}/export`,
      { preHandler: can("export"), ...doc(`Export ${tag} as CSV`) },
      async (request, reply) => {
        const query = listQueryOf(request.query);
        const actor = actorOf(request);
        const fields = Object.keys(schema.shape);
        const csvCell = (value: unknown) => {
          const raw =
            value == null
              ? ""
              : typeof value === "string"
                ? value
                : (JSON.stringify(value) ?? String(value));
          const text = /^[\s\uFEFF]*[=+\-@]/u.test(raw) ? `'${raw}` : raw;
          return `"${text.replace(/"/gu, '""')}"`;
        };
        const rows = [fields.map(csvCell).join(",")];
        let cursor: string | undefined = "first";
        while (cursor) {
          const page = await service.scroll(
            {
              cursor,
              per_page: 500,
              ...(query.search === undefined ? {} : { search: query.search }),
              ...(query.sort === undefined ? {} : { sort: query.sort }),
              ...(query.order === undefined ? {} : { order: query.order }),
              ...(query.active === undefined ? {} : { active: query.active }),
            },
            actor,
          );
          for (const item of page.items)
            rows.push(fields.map((field) => csvCell(item[field])).join(","));
          cursor = page.next_cursor ?? undefined;
        }
        const filename = tag.replace(/[^a-z0-9_-]/giu, "_");
        return reply
          .header("Content-Type", "text/csv; charset=utf-8")
          .header("Content-Disposition", `attachment; filename="${filename}.csv"`)
          .send(rows.join("\r\n"));
      },
    );

  app.get(
    `${path}/:uuid`,
    { preHandler: can("view"), ...doc(`Get one of ${tag}`) },
    async (request) => service.get(uuidOf(request), actorOf(request)),
  );

  app.post(
    path,
    { preHandler: can("create"), ...docsOnly, ...doc(`Create in ${tag}`, { body }) },
    async (request, reply) => {
      const record = await service.create(request.body, actorOf(request));
      return reply.status(201).send(record);
    },
  );

  app.patch(
    `${path}/:uuid`,
    { preHandler: can("update"), ...doc(`Update in ${tag}`) },
    async (request) => service.update(uuidOf(request), request.body, actorOf(request)),
  );

  app.delete(
    `${path}/:uuid`,
    { preHandler: can("delete"), ...doc(`Delete from ${tag}`) },
    async (request, reply) => {
      await service.delete(uuidOf(request), actorOf(request));
      return reply.status(204).send();
    },
  );

  if (suspendEnabled)
    app.post(
      `${path}/:uuid/suspend`,
      { preHandler: can("delete"), ...doc(`Suspend one of ${tag}`) },
      async (request) => service.suspend(uuidOf(request), actorOf(request)),
    );

  app.get(
    `${path}/:uuid/history`,
    { preHandler: can("view"), ...doc(`History of one of ${tag}`) },
    async (request) => service.history(uuidOf(request), actorOf(request)),
  );

  app.post(
    `${path}/:uuid/restore`,
    { preHandler: can("restore"), ...doc(`Restore one of ${tag}`) },
    async (request) => {
      const { version } = RestoreBody.parse(request.body ?? {});
      return service.restore(uuidOf(request), actorOf(request), version);
    },
  );
}
