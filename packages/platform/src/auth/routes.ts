import { createHash, randomBytes } from "node:crypto";
import {
  type Database,
  type FastifyInstance,
  type FastifyRequest,
  HttpError,
  verifyPassword,
} from "@codexsun/framework";
import cookie from "@fastify/cookie";
import { z } from "zod";
import { permissionsOf } from "../rbac/rbac.ts";

export const SESSION_COOKIE = "cx_session";
const SESSION_DAYS = 7;

/** The signed-in user (id = uuid, kept for the ui AuthClient). `permissions` comes with /me and login. */
export type AuthUserView = {
  id: string;
  uuid: string;
  name: string;
  email: string;
  role: string;
  permissions?: string[];
};

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const LoginBody = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(200),
});

type UserRow = {
  id: number;
  uuid: string;
  name: string;
  email: string;
  role: string;
  password_hash: string;
  status: string;
  is_active: number | boolean;
};
const view = (row: Pick<UserRow, "uuid" | "name" | "email" | "role">): AuthUserView => ({
  id: row.uuid,
  uuid: row.uuid,
  name: row.name,
  email: row.email,
  role: row.role,
});

/** The signed-in user for this request, or null. Use it in any app route that needs a user. */
export async function currentUser(
  db: Database,
  request: FastifyRequest,
): Promise<AuthUserView | null> {
  const token = request.cookies?.[SESSION_COOKIE];
  if (!token) return null;
  const row = await db
    .selectFrom("cx_sessions")
    .innerJoin("cx_users", "cx_users.id", "cx_sessions.user_id")
    .select([
      "cx_users.uuid",
      "cx_users.name",
      "cx_users.email",
      "cx_users.role",
      "cx_users.status",
      "cx_users.is_active",
      "cx_sessions.expires_at",
    ])
    .where("cx_sessions.token_hash", "=", sha256(token))
    .where("cx_users.deleted_at", "is", null)
    .executeTakeFirst();
  if (row?.status !== "active" || !row.is_active || new Date(String(row.expires_at)) < new Date())
    return null;
  return view(row as unknown as UserRow);
}

/** POST /api/auth/login, POST /api/auth/logout, GET /api/auth/me. Session = random token in an httpOnly cookie. */
export async function registerAuth(
  app: FastifyInstance,
  db: Database,
  options: { secure: boolean },
): Promise<void> {
  await app.register(cookie);
  const cookieOptions = {
    path: "/",
    httpOnly: true,
    sameSite: "lax" as const,
    secure: options.secure,
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  };
  const user = {
    type: "object",
    properties: {
      id: { type: "string" },
      uuid: { type: "string" },
      name: { type: "string" },
      email: { type: "string" },
      role: { type: "string" },
      permissions: { type: "array", items: { type: "string" } },
    },
  };

  app.post(
    "/api/auth/login",
    { schema: { tags: ["auth"], summary: "Sign in", response: { 200: user } } },
    async (request, reply) => {
      const { email, password } = LoginBody.parse(request.body);
      const row = (await db
        .selectFrom("cx_users")
        .selectAll()
        .where("email", "=", email)
        .where("deleted_at", "is", null)
        .executeTakeFirst()) as UserRow | undefined;
      // One message for every failure, so it does not reveal which emails exist.
      if (
        row?.status !== "active" ||
        !row.is_active ||
        !(await verifyPassword(password, row.password_hash))
      ) {
        throw new HttpError(401, "invalid-login", "Email or password is incorrect.");
      }
      const token = randomBytes(32).toString("hex");
      const expires = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
      await db
        .insertInto("cx_sessions")
        .values({ token_hash: sha256(token), user_id: row.id, expires_at: expires })
        .execute();
      reply.setCookie(SESSION_COOKIE, token, cookieOptions);
      return { ...view(row), permissions: await permissionsOf(db, row.role) };
    },
  );

  app.post(
    "/api/auth/logout",
    { schema: { tags: ["auth"], summary: "Sign out" } },
    async (request, reply) => {
      const token = request.cookies?.[SESSION_COOKIE];
      if (token)
        await db.deleteFrom("cx_sessions").where("token_hash", "=", sha256(token)).execute();
      reply.clearCookie(SESSION_COOKIE, { path: "/" });
      return { ok: true };
    },
  );

  // 200 + user when signed in; 204 (no body) when signed out, so public pages do not log a console error.
  app.get(
    "/api/auth/me",
    {
      schema: {
        tags: ["auth"],
        summary: "Signed-in user (204 when signed out)",
        response: { 200: user, 204: { type: "null", description: "Signed out" } },
      },
    },
    async (request, reply) => {
      const me = await currentUser(db, request);
      if (!me) return reply.status(204).send();
      return { ...me, permissions: await permissionsOf(db, me.role) };
    },
  );
}
