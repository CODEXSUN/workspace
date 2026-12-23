import { allowed, PLATFORM_PERMISSIONS } from "@codexsun/contracts";
import {
  type Database,
  type FastifyInstance,
  HttpError,
  type IModuleContext,
  type ModuleDefinition,
} from "@codexsun/framework";
import { z } from "zod";
import { activityLog, recentActivity } from "./activity/log.ts";
import { currentUser } from "./auth/routes.ts";
import { permissionsOf, syncPermissions } from "./rbac/rbac.ts";

/** The context every module registers with: database, history, permission checks. */
export function createModuleContext(
  db: Database,
): IModuleContext & { permissionKeys: Set<string> } {
  const permissionKeys = new Set<string>(PLATFORM_PERMISSIONS);
  return {
    db,
    activity: activityLog,
    permissionKeys,
    addPermissions: (keys) => {
      for (const key of keys) permissionKeys.add(key);
    },
    // 401 when signed out, 403 without the permission; otherwise request.actor = who is calling.
    can: (permission) => async (request) => {
      const user = await currentUser(db, request);
      if (!user) throw new HttpError(401, "signed-out", "Please sign in.");
      const permissions = await permissionsOf(db, user.role);
      if (!allowed({ permissions }, permission)) {
        throw new HttpError(403, "forbidden", `You do not have permission: ${permission}.`);
      }
      request.actor = { uuid: user.uuid, name: user.name, role: user.role, ip: request.ip };
    },
  };
}

const ActivityQuery = z.object({
  table: z.string().max(64).optional(),
  record: z.string().max(8).optional(),
  page: z.coerce.number().int().min(1).default(1),
  per_page: z.coerce.number().int().min(1).max(500).default(100),
});

/** Registers every module, the activity API, then saves the permission catalogue (admin gets all of it). */
export async function registerModules(
  app: FastifyInstance,
  db: Database,
  modules: ModuleDefinition<never>[],
) {
  const ctx = createModuleContext(db);
  for (const module of modules) module.register(app, ctx);

  app.get(
    "/api/activity",
    {
      preHandler: ctx.can("activity.view"),
      schema: { tags: ["activity"], summary: "Recent changes (all modules)" },
    },
    async (request) => {
      const query = ActivityQuery.parse(request.query);
      return recentActivity(db, { ...query, perPage: query.per_page });
    },
  );

  await syncPermissions(db, [...ctx.permissionKeys]);
  return ctx;
}
