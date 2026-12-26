import { allowed, PLATFORM_PERMISSIONS } from "@codexsun/contracts";
import {
  type Database,
  type FastifyInstance,
  HttpError,
  type IModuleContext,
  type ModuleDefinition,
  physicalTable,
  uid,
} from "@codexsun/framework";
import { z } from "zod";
import { activityLog, recentActivity } from "./activity/log.ts";
import { currentSessionUser } from "./auth/routes.ts";
import { permissionsOf, syncPermissions } from "./rbac/rbac.ts";
import { applyReferenceData } from "./reference.ts";

/** The context every module registers with: database, history, permission checks. */
export function createModuleContext(
  db: Database,
  firmScopedTables: Set<string> = new Set(),
  firmsEnabled = firmScopedTables.size > 0,
): IModuleContext & {
  permissionKeys: Set<string>;
  roleDefaults: Map<string, Set<string>>;
  scopedDefaults: Array<{ role: string; scope: string[]; grants: string[] }>;
} {
  const permissionKeys = new Set<string>(PLATFORM_PERMISSIONS);
  const roleDefaults = new Map<string, Set<string>>();
  const scopedDefaults: Array<{ role: string; scope: string[]; grants: string[] }> = [];
  return {
    db,
    activity: activityLog,
    firmScopedTables,
    permissionKeys,
    roleDefaults,
    scopedDefaults,
    addPermissions: (keys) => {
      for (const key of keys) permissionKeys.add(key);
    },
    addRoleDefaults: (defaults, scope = []) => {
      for (const [role, keys] of Object.entries(defaults)) {
        if (role === "admin") scopedDefaults.push({ role, scope, grants: keys });
        const current = roleDefaults.get(role) ?? new Set<string>();
        for (const key of keys) current.add(key);
        roleDefaults.set(role, current);
      }
    },
    // 401 when signed out, 403 without the permission; otherwise request.actor = who is calling.
    can:
      (permission, options = {}) =>
      async (request) => {
        const session = await currentSessionUser(db, request, firmsEnabled);
        if (!session) throw new HttpError(401, "signed-out", "Please sign in.");
        if (options.firmScoped && session.firmId === undefined)
          throw new HttpError(
            403,
            "firm-required",
            "Choose a firm you belong to before using this module.",
          );
        if (
          options.firmRequiredIfMember &&
          session.user.firms?.length &&
          session.firmId === undefined
        )
          throw new HttpError(
            403,
            "firm-required",
            "Choose a firm you belong to before viewing activity.",
          );
        const role = firmsEnabled
          ? (session.user.firm?.role ?? session.user.role)
          : session.user.role;
        const permissions = await permissionsOf(db, role);
        if (!allowed({ permissions }, permission)) {
          throw new HttpError(403, "forbidden", `You do not have permission: ${permission}.`);
        }
        request.actor = {
          uuid: session.user.uuid,
          name: session.user.name,
          role,
          ip: request.ip,
          permissions,
          ...(session.firmId === undefined ? {} : { firmId: session.firmId }),
        };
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
  const firmScopedTables = new Set(
    modules
      .filter((module) => module.firmScoped)
      .flatMap((module) => [module.table, physicalTable(module.table)]),
  );
  const ctx = createModuleContext(db, firmScopedTables, firmScopedTables.size > 0);
  for (const module of modules) module.register(app, ctx);

  app.get(
    "/api/activity",
    {
      preHandler: ctx.can("activity.view", { firmRequiredIfMember: true }),
      schema: { tags: ["activity"], summary: "Recent changes (all modules)" },
    },
    async (request) => {
      const query = ActivityQuery.parse(request.query);
      return recentActivity(db, {
        ...query,
        perPage: query.per_page,
        firmId: request.actor?.firmId,
      });
    },
  );

  app.get(
    "/api/roles",
    {
      preHandler: ctx.can("roles.manage"),
      schema: { tags: ["roles"], summary: "List roles and rights" },
    },
    async () => {
      const roles = await db
        .selectFrom("cx_roles")
        .select(["key", "name"])
        .orderBy("key")
        .execute();
      const permissions = await db
        .selectFrom("cx_permissions")
        .select("key")
        .orderBy("key")
        .execute();
      const grants = await db
        .selectFrom("cx_role_permissions")
        .select(["role_key", "permission_key", "is_allowed"])
        .execute();
      return roles.map((role) => ({
        key: role.key,
        name: role.name,
        rights: permissions.map((right) => ({
          key: right.key,
          allowed: grants.some(
            (grant) =>
              grant.role_key === role.key && grant.permission_key === right.key && grant.is_allowed,
          ),
        })),
      }));
    },
  );
  app.put(
    "/api/roles/:role/rights/:right",
    {
      preHandler: ctx.can("roles.manage"),
      schema: { tags: ["roles"], summary: "Grant or revoke one role right" },
    },
    async (request) => {
      const params = z
        .object({ role: z.string().min(1).max(32), right: z.string().min(1).max(120) })
        .parse(request.params);
      const body = z.object({ allowed: z.boolean() }).parse(request.body);
      const role = await db
        .selectFrom("cx_roles")
        .select("key")
        .where("key", "=", params.role)
        .executeTakeFirst();
      const right = await db
        .selectFrom("cx_permissions")
        .select("key")
        .where("key", "=", params.right)
        .executeTakeFirst();
      if (!role || !right) throw new HttpError(404, "not-found", "Role or right was not found.");
      await db
        .insertInto("cx_role_permissions")
        .values({ role_key: params.role, permission_key: params.right, is_allowed: body.allowed })
        .onDuplicateKeyUpdate({ is_allowed: body.allowed })
        .execute();
      const actor = request.actor;
      await activityLog.record(db, {
        table: "cx_role_permissions",
        record_uuid: uid(),
        action: "update",
        before: null,
        after: { role_key: params.role, permission_key: params.right, is_allowed: body.allowed },
        actor: actor ?? { uuid: "", name: "Unknown", role: "admin", ip: request.ip },
      });
      return { role: params.role, right: params.right, allowed: body.allowed };
    },
  );

  await syncPermissions(
    db,
    [...ctx.permissionKeys],
    Object.fromEntries([...ctx.roleDefaults].map(([role, keys]) => [role, [...keys]])),
    ctx.scopedDefaults,
  );
  await applyReferenceData(
    db,
    modules.flatMap((module) => module.referenceData),
  );
  return ctx;
}
