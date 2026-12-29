import { createReadStream } from "node:fs";
import { rm, stat } from "node:fs/promises";
import type { PrivateFileRule } from "@codexsun/contracts";
import multipart from "@fastify/multipart";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { z } from "zod";
import type { Actor, IModuleContext } from "../contracts/index.ts";
import { sql } from "../database/connection.ts";
import { actorOf } from "../http/crud-routes.ts";
import { HttpError } from "../http/errors.ts";
import { fileLimit, requireChange } from "./rules.ts";
import { filePath, isFileId, storeUpload } from "./storage.ts";

const missing = () => new HttpError(404, "not-found", "File not found.");
async function anyRight(
  ctx: IModuleContext,
  request: FastifyRequest,
  rights: string[],
  firmScoped = false,
) {
  for (const right of rights) {
    try {
      await ctx.can(right, { firmScoped })(request);
      return;
    } catch (error) {
      if (!(error instanceof HttpError) || error.statusCode !== 403) throw error;
    }
  }
  throw new HttpError(403, "forbidden", "You do not have permission for this file.");
}

/** Register once per server before the module routes. */
export async function registerFileMultipart(app: FastifyInstance) {
  await app.register(multipart, { throwFileSizeLimit: true, preservePath: true });
}

export function registerPrivateFiles(
  app: FastifyInstance,
  options: {
    module: string;
    table: string;
    rules: Map<string, PrivateFileRule>;
    service: { get(uuid: string, actor?: Actor): Promise<unknown> };
    ctx: IModuleContext;
    firmScoped?: boolean;
  },
) {
  const { module, table, rules, service, ctx, firmScoped = false } = options;
  const path = `/api/${module}`;
  app.post(
    `${path}/files`,
    {
      preHandler: async (request) =>
        anyRight(ctx, request, [`${module}.create`, `${module}.update`], firmScoped),
    },
    async (request, reply) => {
      const field = String((request.query as { field?: string }).field ?? "");
      const rule = rules.get(field);
      if (!rule) throw new HttpError(422, "validation", "Choose a valid file field.");
      const actor = actorOf(request);
      requireChange(actor, rule);
      if (!request.isMultipart())
        throw new HttpError(422, "validation", "Send one multipart file.");
      let saved: Awaited<ReturnType<typeof storeUpload>> | undefined;
      try {
        for await (const part of request.parts({
          preservePath: true,
          limits: {
            files: 1,
            fields: 0,
            parts: 1,
            fileSize: Math.max(fileLimit(rule, "image/jpeg"), fileLimit(rule, "application/pdf")),
          },
        })) {
          if (part.type !== "file" || saved)
            throw new HttpError(422, "validation", "Send one multipart file.");
          saved = await storeUpload(part, rule);
        }
        if (!saved) throw new HttpError(422, "validation", "Send one multipart file.");
        await ctx.db
          .insertInto("cx_files")
          .values({
            ...saved,
            module,
            field,
            firm_id: actor.firmId ?? null,
            uploaded_by: actor.uuid,
            created_by: actor.uuid,
            updated_by: actor.uuid,
          })
          .execute();
        const { uuid, name, type, size } = saved;
        return reply.code(201).send({ uuid, name, type, size });
      } catch (error) {
        if (saved)
          await Promise.all([
            rm(filePath(saved.uuid), { force: true }),
            rm(filePath(saved.uuid, true), { force: true }),
          ]);
        if ((error as { code?: string }).code?.startsWith("FST_"))
          throw new HttpError(422, "validation", "Send one file within the field size limit.");
        throw error;
      }
    },
  );
  const rightsFor = (rule: PrivateFileRule) => {
    const rights = rule.open ?? `${module}.files`;
    return Array.isArray(rights) ? rights : [rights];
  };
  const authorize = async (request: FastifyRequest, uuid: string, rights: string[]) => {
    try {
      await anyRight(ctx, request, rights, firmScoped);
      await service.get(uuid, actorOf(request));
    } catch (error) {
      if (error instanceof HttpError && [401, 403, 404].includes(error.statusCode)) throw missing();
      throw error;
    }
  };
  app.get(`${path}/:uuid/files`, async (request) => {
    const { uuid } = request.params as { uuid: string };
    await authorize(request, uuid, [...new Set([...rules.values()].flatMap(rightsFor))]);
    const files = await ctx.db
      .selectFrom("cx_files")
      .select(["uuid", "field", "row_uuid", "name", "type", "size"])
      .where("module", "=", module)
      .where("record_uuid", "=", uuid)
      .where(sql<boolean>`${sql.ref("firm_id")} <=> ${actorOf(request).firmId ?? null}`)
      .where("linked", "=", true)
      .where("deleted_at", "is", null)
      .execute();
    const visible = [];
    for (const file of files) {
      const rule = rules.get(String(file.field));
      if (!rule) continue;
      try {
        await anyRight(ctx, request, rightsFor(rule), firmScoped);
      } catch (error) {
        if (error instanceof HttpError && error.statusCode === 403) continue;
        throw error;
      }
      visible.push({
        uuid: file.uuid,
        field: file.field,
        row: file.row_uuid ?? null,
        name: file.name,
        type: file.type,
        size: Number(file.size),
      });
    }
    return visible;
  });
  for (const thumb of [false, true])
    app.get(`${path}/:uuid/files/:file${thumb ? "/thumb" : ""}`, async (request, reply) => {
      const { uuid, file: id } = request.params as { uuid: string; file: string };
      if (!isFileId(id)) throw missing();
      await authorize(request, uuid, [...new Set([...rules.values()].flatMap(rightsFor))]);
      const file = await ctx.db
        .selectFrom("cx_files")
        .selectAll()
        .where("uuid", "=", id)
        .where("module", "=", module)
        .where("record_uuid", "=", uuid)
        .where(sql<boolean>`${sql.ref("firm_id")} <=> ${actorOf(request).firmId ?? null}`)
        .where("deleted_at", "is", null)
        .executeTakeFirst();
      if (
        !file ||
        (!file.linked && !file.locked_at) ||
        (thumb && !String(file.type).startsWith("image/"))
      )
        throw missing();
      const rule = rules.get(String(file.field));
      if (!rule) throw missing();
      await authorize(request, uuid, rightsFor(rule));
      const pathOnDisk = filePath(id, thumb);
      try {
        await stat(pathOnDisk);
      } catch {
        throw missing();
      }
      if (!thumb)
        await ctx.activity.record(ctx.db, {
          table,
          record_uuid: uuid,
          action: "open",
          before: null,
          after: { file: id, name: file.name },
          actor: actorOf(request),
        });
      const name = String(file.name)
        .replace(/[^a-zA-Z0-9._ -]/gu, "_")
        .replace(/["\\]/gu, "_");
      return reply
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "private, no-store")
        .header(
          "Content-Disposition",
          `${file.type === "application/pdf" ? "attachment" : "inline"}; filename="${name}"`,
        )
        .type(String(file.type))
        .send(createReadStream(pathOnDisk));
    });
}
