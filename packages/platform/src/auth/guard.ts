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
 * Low-level guard by role, for a route outside any module (module routes use permissions via `can()` instead):
 * `preHandler: requireUser(db)` (signed in) or `requireUser(db, ["admin", "sa"])`. 401 signed out, 403 wrong role.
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
