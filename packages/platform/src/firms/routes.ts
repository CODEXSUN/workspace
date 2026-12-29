import { FIRM_ROLES, type FirmRole, type FirmSummary } from "@codexsun/contracts";
import { type Database, type FastifyInstance, HttpError, sql, uid } from "@codexsun/framework";
import { z } from "zod";
import { activityLog } from "../activity/log.ts";
import { currentSessionUser } from "../auth/routes.ts";

const CreateFirm = z.object({
  name: z.string().trim().min(1).max(190),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_-]{2,32}$/u),
  state: z.string().trim().min(1).max(64),
  gstin: z.string().trim().min(1).max(32),
});
const UpdateFirm = CreateFirm.partial()
  .extend({ is_active: z.boolean().optional() })
  .refine((value) => Object.keys(value).length > 0);
const AddMember = z.object({
  user_uuid: z.string().regex(/^[a-z0-9]{8}$/iu),
  role: z.enum(FIRM_ROLES),
});
const params = z.object({ firm: z.string().regex(/^[a-z0-9]{8}$/iu) });
const memberParams = params.extend({ user: z.string().regex(/^[a-z0-9]{8}$/iu) });

type FirmRow = {
  id: number;
  uuid: string;
  name: string;
  code: string;
  state: string;
  gstin: string;
  is_active: boolean | number;
};
const summary = (row: FirmRow, role: FirmRole): FirmSummary => ({
  uuid: row.uuid,
  name: row.name,
  code: row.code,
  role,
});
const actor = (
  session: NonNullable<Awaited<ReturnType<typeof currentSessionUser>>>,
  ip: string,
) => ({
  uuid: session.user.uuid,
  name: session.user.name,
  role: session.user.firm?.role ?? session.user.role,
  firmId: session.firmId,
  ip,
});
const signIn = async (db: Database, request: Parameters<typeof currentSessionUser>[1]) => {
  const session = await currentSessionUser(db, request);
  if (!session) throw new HttpError(401, "signed-out", "Please sign in.");
  return session;
};
const ownerOf = (session: Awaited<ReturnType<typeof signIn>>, firmUuid: string) => {
  if (!session.firmId || session.user.firm?.uuid !== firmUuid || session.user.firm.role !== "owner")
    throw new HttpError(403, "forbidden", "Only an owner of this firm can make that change.");
};
const duplicate = (error: unknown) => (error as { code?: string }).code === "ER_DUP_ENTRY";

/** Firm setup and owner membership changes. Record access still comes from the shared module service. */
export function registerFirmRoutes(app: FastifyInstance, db: Database) {
  app.post(
    "/api/firms",
    {
      schema: {
        tags: ["firms"],
        summary: "Create a firm and make the signed-in user its owner",
        body: {
          type: "object",
          properties: {
            name: { type: "string" },
            code: { type: "string" },
            state: { type: "string" },
            gstin: { type: "string" },
          },
          required: ["name", "code", "state", "gstin"],
        },
      },
    },
    async (request, reply) => {
      const session = await signIn(db, request);
      if (session.user.role !== "sa" && session.user.role !== "admin")
        throw new HttpError(403, "forbidden", "Only an admin can create a firm.");
      const values = CreateFirm.parse(request.body);
      const id = await db
        .transaction()
        .execute(async (trx) => {
          const firmUuid = uid();
          const inserted = await trx
            .insertInto("cx_firms")
            .values({ uuid: firmUuid, ...values })
            .executeTakeFirst();
          const firmId = Number(inserted.insertId);
          if (!firmId) throw new HttpError(500, "internal", "Could not create the firm.");
          await trx
            .insertInto("cx_firm_memberships")
            .values({ uuid: uid(), firm_id: firmId, user_id: session.userId, role: "owner" })
            .execute();
          await trx
            .updateTable("cx_sessions")
            .set({ firm_id: firmId })
            .where("token_hash", "=", session.tokenHash)
            .execute();
          await activityLog.record(trx, {
            table: "cx_firms",
            record_uuid: firmUuid,
            action: "create",
            before: null,
            after: { ...values, is_active: true },
            actor: { ...actor(session, request.ip), firmId },
          });
          return { uuid: firmUuid, firmId };
        })
        .catch((error: unknown) => {
          if (duplicate(error))
            throw new HttpError(409, "conflict", "That firm code is already in use.");
          throw error;
        });
      const created = (await db
        .selectFrom("cx_firms")
        .selectAll()
        .where("uuid", "=", id.uuid)
        .executeTakeFirst()) as FirmRow | undefined;
      if (!created) throw new HttpError(500, "internal", "Could not read the created firm.");
      const firm = summary(created, "owner");
      return reply.code(201).send({ ...firm, is_active: Boolean(created.is_active) });
    },
  );

  app.patch(
    "/api/firms/:firm",
    {
      schema: {
        tags: ["firms"],
        summary: "Update the active firm",
        params: { type: "object", properties: { firm: { type: "string" } }, required: ["firm"] },
      },
    },
    async (request) => {
      const session = await signIn(db, request);
      const { firm: firmUuid } = params.parse(request.params);
      ownerOf(session, firmUuid);
      const values = UpdateFirm.parse(request.body);
      const before = (await db
        .selectFrom("cx_firms")
        .selectAll()
        .where("uuid", "=", firmUuid)
        .where("deleted_at", "is", null)
        .executeTakeFirst()) as FirmRow | undefined;
      if (!before) throw new HttpError(404, "not-found", "Firm not found.");
      try {
        await db
          .updateTable("cx_firms")
          .set({ ...values, updated_at: sql`CURRENT_TIMESTAMP` })
          .where("uuid", "=", firmUuid)
          .where("deleted_at", "is", null)
          .execute();
      } catch (error) {
        if (duplicate(error))
          throw new HttpError(409, "conflict", "That firm code is already in use.");
        throw error;
      }
      const after = (await db
        .selectFrom("cx_firms")
        .selectAll()
        .where("uuid", "=", firmUuid)
        .executeTakeFirst()) as FirmRow | undefined;
      await activityLog.record(db, {
        table: "cx_firms",
        record_uuid: firmUuid,
        action: "update",
        before,
        after,
        actor: actor(session, request.ip),
      });
      return {
        ...summary(after as FirmRow, "owner"),
        state: after?.state,
        gstin: after?.gstin,
        is_active: Boolean(after?.is_active),
      };
    },
  );

  app.post(
    "/api/firms/:firm/members",
    {
      schema: {
        tags: ["firms"],
        summary: "Add or restore a firm member",
        params: { type: "object", properties: { firm: { type: "string" } }, required: ["firm"] },
        body: {
          type: "object",
          properties: {
            user_uuid: { type: "string" },
            role: { type: "string", enum: [...FIRM_ROLES] },
          },
          required: ["user_uuid", "role"],
        },
      },
    },
    async (request, reply) => {
      const session = await signIn(db, request);
      const { firm: firmUuid } = params.parse(request.params);
      ownerOf(session, firmUuid);
      const input = AddMember.parse(request.body);
      const target = await db
        .selectFrom("cx_users")
        .select(["id", "uuid", "name", "email"])
        .where("uuid", "=", input.user_uuid)
        .where("deleted_at", "is", null)
        .where("status", "=", "active")
        .where("is_active", "=", true)
        .executeTakeFirst();
      if (!target) throw new HttpError(404, "not-found", "User not found.");
      const existing = await db
        .selectFrom("cx_firm_memberships")
        .selectAll()
        .where("firm_id", "=", session.firmId as number)
        .where("user_id", "=", Number(target.id))
        .executeTakeFirst();
      const memberUuid = existing?.uuid ? String(existing.uuid) : uid();
      if (existing) {
        await db
          .updateTable("cx_firm_memberships")
          .set({
            role: input.role,
            is_active: true,
            deleted_at: null,
            updated_at: sql`CURRENT_TIMESTAMP`,
          })
          .where("id", "=", existing.id)
          .execute();
      } else {
        await db
          .insertInto("cx_firm_memberships")
          .values({
            uuid: memberUuid,
            firm_id: session.firmId as number,
            user_id: Number(target.id),
            role: input.role,
          })
          .execute();
      }
      const firm = (await db
        .selectFrom("cx_firms")
        .selectAll()
        .where("id", "=", session.firmId as number)
        .executeTakeFirst()) as FirmRow;
      await activityLog.record(db, {
        table: "cx_firm_memberships",
        record_uuid: memberUuid,
        action: existing ? "update" : "create",
        before: existing ?? null,
        after: {
          ...existing,
          uuid: memberUuid,
          user_uuid: target.uuid,
          role: input.role,
          is_active: true,
        },
        actor: actor(session, request.ip),
      });
      return reply.code(existing ? 200 : 201).send({
        uuid: memberUuid,
        user: { uuid: target.uuid, name: target.name, email: target.email },
        firm: summary(firm, input.role),
        role: input.role,
        is_active: true,
      });
    },
  );

  app.delete(
    "/api/firms/:firm/members/:user",
    {
      schema: {
        tags: ["firms"],
        summary: "Remove a firm member",
        params: {
          type: "object",
          properties: { firm: { type: "string" }, user: { type: "string" } },
          required: ["firm", "user"],
        },
      },
    },
    async (request, reply) => {
      const session = await signIn(db, request);
      const { firm: firmUuid, user: userUuid } = memberParams.parse(request.params);
      ownerOf(session, firmUuid);
      const target = await db
        .selectFrom("cx_users")
        .select("id")
        .where("uuid", "=", userUuid)
        .executeTakeFirst();
      if (!target) throw new HttpError(404, "not-found", "Firm member not found.");
      const membership = await db
        .selectFrom("cx_firm_memberships")
        .selectAll()
        .where("firm_id", "=", session.firmId as number)
        .where("user_id", "=", Number(target.id))
        .where("is_active", "=", true)
        .where("deleted_at", "is", null)
        .executeTakeFirst();
      if (!membership) throw new HttpError(404, "not-found", "Firm member not found.");
      if (membership.role === "owner") {
        const owners = await db
          .selectFrom("cx_firm_memberships")
          .select(sql<number>`count(*)`.as("count"))
          .where("firm_id", "=", session.firmId as number)
          .where("role", "=", "owner")
          .where("is_active", "=", true)
          .where("deleted_at", "is", null)
          .executeTakeFirst();
        if (Number(owners?.count ?? 0) <= 1)
          throw new HttpError(409, "conflict", "A firm must keep at least one active owner.");
      }
      await db
        .updateTable("cx_firm_memberships")
        .set({ is_active: false, updated_at: sql`CURRENT_TIMESTAMP` })
        .where("id", "=", membership.id)
        .execute();
      await activityLog.record(db, {
        table: "cx_firm_memberships",
        record_uuid: String(membership.uuid),
        action: "update",
        before: membership,
        after: { ...membership, is_active: false },
        actor: actor(session, request.ip),
      });
      return reply.status(204).send();
    },
  );
}
