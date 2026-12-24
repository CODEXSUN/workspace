// @codexsun/platform: sign-in, roles and permissions (RBAC), history of every record (activity log).
import type { Database, FastifyInstance, ModuleDefinition } from "@codexsun/framework";
import { activityMigrations } from "./activity/migrations.ts";
import { authMigrations } from "./auth/migrations.ts";
import { registerAuth } from "./auth/routes.ts";
import { seedDeskUsers } from "./auth/seed.ts";
import { registerModules } from "./context.ts";
import { rbacMigrations } from "./rbac/migrations.ts";
import { sequenceMigrations } from "./sequences/migrations.ts";

export { activityLog, recentActivity } from "./activity/log.ts";
export { requireUser } from "./auth/guard.ts";
export { type AuthUserView, currentUser, SESSION_COOKIE } from "./auth/routes.ts";
export { seedDeskUsers } from "./auth/seed.ts";
export { createModuleContext } from "./context.ts";
export { permissionsOf, syncPermissions } from "./rbac/rbac.ts";
export { applyReferenceData } from "./reference.ts";

/** All platform migrations (users, sessions, roles, permissions, activity), run before the app's own. */
export const platformMigrations = { ...authMigrations, ...rbacMigrations, ...activityMigrations, ...sequenceMigrations };

/**
 * Sign-in API, desk users from .env, then every module (routes + permissions) and the activity API.
 * Pass to startServer({ register }): `register: (app, db) => registerPlatform(app, db, modules)`.
 */
export async function registerPlatform(
  app: FastifyInstance,
  db: Database,
  modules: ModuleDefinition<never>[] = [],
): Promise<void> {
  await registerAuth(app, db, { secure: process.env.NODE_ENV === "production" });
  const created = await seedDeskUsers(db);
  if (created.length) app.log.info(`platform: created desk users ${created.join(", ")}`);
  await registerModules(app, db, modules);
}
