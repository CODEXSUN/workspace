import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";
import type { BaseService } from "./service.ts";

export type CrudRoutesOptions<T extends { uuid: string }, Input extends Record<string, unknown>> = {
  /** e.g. "/api/samples" (module plural). */
  path: string;
  /** OpenAPI tag, e.g. "samples". */
  tag: string;
  service: BaseService<T, Input>;
  schema: z.ZodType<Input>;
  /** Runs before every route (e.g. platform requireUser()). */
  guard?: preHandlerAsyncHookHandler;
};

const ListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  per_page: z.coerce.number().int().min(1).max(500).optional(),
  search: z.string().max(200).optional(),
  sort: z.string().max(64).optional(),
  order: z.enum(["asc", "desc"]).optional(),
});

/** GET list, GET :uuid, POST, PATCH :uuid, DELETE :uuid with OpenAPI docs. */
export function registerCrudRoutes<
  T extends { uuid: string },
  Input extends Record<string, unknown>,
>(app: FastifyInstance, { path, tag, service, schema, guard }: CrudRoutesOptions<T, Input>): void {
  // Body schema is for the API docs only; validation is done once, by the shared zod schema in the service.
  const { $schema: _dialect, ...body } = z.toJSONSchema(schema, {
    io: "input",
    unrepresentable: "any",
    target: "draft-7",
  }) as Record<string, unknown>;
  const docsOnly = { validatorCompiler: () => (data: unknown) => ({ value: data }) };
  const pre = guard ? { preHandler: guard } : {};
  const uuidOf = (request: FastifyRequest) => (request.params as { uuid: string }).uuid;

  app.get(path, { ...pre, schema: { tags: [tag], summary: `List ${tag}` } }, async (request) => {
    const query = ListQuerySchema.parse(request.query);
    return service.list({ ...query, perPage: query.per_page });
  });
  app.get(
    `${path}/:uuid`,
    { ...pre, schema: { tags: [tag], summary: `Get one of ${tag}` } },
    async (request) => service.get(uuidOf(request)),
  );
  app.post(
    path,
    { ...pre, ...docsOnly, schema: { tags: [tag], summary: `Create in ${tag}`, body } },
    async (request, reply) => {
      const record = await service.create(request.body);
      return reply.status(201).send(record);
    },
  );
  app.patch(
    `${path}/:uuid`,
    { ...pre, schema: { tags: [tag], summary: `Update in ${tag}` } },
    async (request) => service.update(uuidOf(request), request.body),
  );
  app.delete(
    `${path}/:uuid`,
    { ...pre, schema: { tags: [tag], summary: `Delete from ${tag}` } },
    async (request, reply) => {
      await service.delete(uuidOf(request));
      return reply.status(204).send();
    },
  );
}
