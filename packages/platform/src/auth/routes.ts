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
import { clientAddress, LoginFailureLimiter } from "./login-protection.ts";

export const SESSION_COOKIE = "cx_session";
const SESSION_DAYS = 7;
const EMAIL_FAILURE_LIMIT = 5;
const ADDRESS_FAILURE_LIMIT = 30;
const RATE_LIMIT_MESSAGE = "Too many sign-in attempts. Try again later.";
const DUMMY_PASSWORD_HASH =
  "scrypt$00112233445566778899aabbccddeeff$3d4d71e6d0349f2d9610c3f230d689a300f9f5d335c423094f1279bc1de671be858287641b6df528f01499e26e9ea9f60e0b167d02fb93f3ded011b0fdb54b81";
const defaultLoginLimiter = new LoginFailureLimiter();

export type RegisterAuthOptions = {
  secure: boolean;
  limiter?: LoginFailureLimiter;
  /** Exact comma-separated IPs of direct reverse proxies. Defaults to process.env.TRUST_PROXY. */
  trustedProxies?: readonly string[];
  /** Internal seam for tests; production always uses the framework scrypt verifier. */
  passwordVerifier?: typeof verifyPassword;
};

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
  options: RegisterAuthOptions,
): Promise<void> {
  const limiter = options.limiter ?? defaultLoginLimiter;
  const passwordVerifier = options.passwordVerifier ?? verifyPassword;
  const trustProxy = options.trustedProxies?.join(",") ?? process.env.TRUST_PROXY;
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
      const emailKey = `email:${email}`;
      const address = clientAddress(
        request.raw.socket.remoteAddress ?? request.ip,
        request.headers["x-forwarded-for"],
        trustProxy,
      );
      const addressKey = `address:${address}`;
      const currentWait = () =>
        Math.max(
          limiter.retryAfter(emailKey, EMAIL_FAILURE_LIMIT) ?? 0,
          limiter.retryAfter(addressKey, ADDRESS_FAILURE_LIMIT) ?? 0,
        );
      const rateLimited = (retryAfter: number): never => {
        reply.header("Retry-After", String(retryAfter));
        throw new HttpError(429, "too-many-attempts", RATE_LIMIT_MESSAGE);
      };
      const waitBeforeCheck = currentWait();
      if (waitBeforeCheck) rateLimited(waitBeforeCheck);
      const row = (await db
        .selectFrom("cx_users")
        .selectAll()
        .where("email", "=", email)
        .where("deleted_at", "is", null)
        .executeTakeFirst()) as UserRow | undefined;
      // One message for every failure, so it does not reveal which emails exist.
      const passwordMatches = await passwordVerifier(password, row?.password_hash ?? DUMMY_PASSWORD_HASH);
      if (row?.status !== "active" || !row.is_active || !passwordMatches) {
        const retryAfter = Math.max(
          limiter.recordFailure(emailKey, EMAIL_FAILURE_LIMIT) ?? 0,
          limiter.recordFailure(addressKey, ADDRESS_FAILURE_LIMIT) ?? 0,
        );
        if (retryAfter) rateLimited(retryAfter);
        throw new HttpError(401, "invalid-login", "Email or password is incorrect.");
      }
      const waitAfterCheck = currentWait();
      if (waitAfterCheck) rateLimited(waitAfterCheck);
      const token = randomBytes(32).toString("hex");
      const expires = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
      await db
        .insertInto("cx_sessions")
        .values({ token_hash: sha256(token), user_id: row.id, expires_at: expires })
        .execute();
      limiter.clear(emailKey);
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
