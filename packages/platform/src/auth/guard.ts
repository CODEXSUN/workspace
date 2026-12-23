import { type Database, HttpError } from "@codexsun/framework";
import type { FastifyRequest } from "fastify";
import { type AuthUserView, currentUser } from "./routes.ts";

declare module "fastify" {
  interface FastifyRequest {
    /** Set by requireUser(): the signed-in user for this request. */
    user?: AuthUserView;
  }
}

/**
 * Route guard: 401 when signed out, 403 when the role is not allowed. Use as a preHandler:
 * `registerCrudRoutes(app, { …, guard: requireUser(db) })` or `requireUser(db, ["admin", "sa"])`.
 * The browser hides desks by role too, but only this server check is the real boundary.
 */
export function requireUser(db: Database, roles?: readonly string[]) {
  return async (request: FastifyRequest): Promise<void> => {
    const user = await currentUser(db, request);
    if (!user) throw new HttpError(401, "signed-out", "Please sign in.");
    if (roles && !roles.includes(user.role))
      throw new HttpError(403, "forbidden", "You do not have access to this.");
    request.user = user;
  };
}
