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
});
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
  { path, tag, service, schema, can }: CrudRoutesOptions,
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
    const query = ListQuerySchema.parse(request.query);
    const actor = actorOf(request);
    return query.cursor ? service.scroll(query, actor) : service.list(query, actor);
  });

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
