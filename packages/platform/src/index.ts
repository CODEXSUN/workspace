// @codexsun/platform: sign-in, roles and permissions (RBAC), history of every record (activity log).
import type { Database, FastifyInstance, ModuleDefinition } from "@codexsun/framework";
import { cleanPrivateFiles, registerFileMultipart } from "@codexsun/framework";
import { activityMigrations } from "./activity/migrations.ts";
import { authMigrations } from "./auth/migrations.ts";
import { registerAuth } from "./auth/routes.ts";
import { seedDeskUsers } from "./auth/seed.ts";
import { registerModules } from "./context.ts";
import { fileMigrations } from "./files/migrations.ts";
import { firmMigrations } from "./firms/migrations.ts";
import { registerFirmRoutes } from "./firms/routes.ts";
import { changelogMigrations } from "./modules/changelog/migrations.ts";
import { loadApprovedChangelogEntries } from "./modules/changelog/loader.ts";
import { registerChangelogRoutes } from "./modules/changelog/routes.ts";
import type { ChangelogEntryInput } from "./modules/changelog/types.ts";
import { rbacMigrations } from "./rbac/migrations.ts";
import { sequenceMigrations } from "./sequences/migrations.ts";

export { activityLog, recentActivity } from "./activity/log.ts";
export { requireUser } from "./auth/guard.ts";
export { type AuthUserView, currentUser, registerAuth, SESSION_COOKIE } from "./auth/routes.ts";
export { seedDeskUsers } from "./auth/seed.ts";
export { createModuleContext, registerModules } from "./context.ts";
export { firmScopeMigrations } from "./firms/migrations.ts";
export { registerFirmRoutes } from "./firms/routes.ts";
export { permissionsOf, syncPermissions } from "./rbac/rbac.ts";
export { applyReferenceData } from "./reference.ts";
export { loadApprovedChangelogEntries } from "./modules/changelog/loader.ts";
export { registerChangelogRoutes } from "./modules/changelog/routes.ts";
export type { ChangelogEntryInput, ChangelogViewEntry, ChangelogViewItem } from "./modules/changelog/types.ts";

/** All platform migrations (users, sessions, roles, permissions, activity), run before the app's own. */
export const platformMigrations = {
  ...authMigrations,
  ...rbacMigrations,
  ...activityMigrations,
  ...sequenceMigrations,
  ...fileMigrations,
  ...firmMigrations,
  ...changelogMigrations,
};

export type PlatformOptions = { changelogEntries?: readonly ChangelogEntryInput[] };

/**
 * Sign-in API, desk users from .env, then every module (routes + permissions) and the activity API.
 * Pass to startServer({ register }): `register: (app, db) => registerPlatform(app, db, modules)`.
 */
export async function registerPlatform(
  app: FastifyInstance,
  db: Database,
  modules: ModuleDefinition<never>[] = [],
  options: PlatformOptions = {},
): Promise<void> {
  const firmsEnabled = modules.some((module) => module.firmScoped);
  await registerFileMultipart(app);
  await registerAuth(app, db, {
    secure: process.env.NODE_ENV === "production",
    firmsEnabled,
  });
  registerChangelogRoutes(app, db);
  await loadApprovedChangelogEntries(db, options.changelogEntries ?? []);
  if (firmsEnabled) registerFirmRoutes(app, db);
  const created = await seedDeskUsers(db);
  if (created.length) app.log.info(`platform: created desk users ${created.join(", ")}`);
  await registerModules(app, db, modules);
  if (process.env.FILES_DIR) {
    const clean = () =>
      cleanPrivateFiles(db, (message) => app.log.warn(message))
        .then((count) => {
          if (count) app.log.info({ count }, "Private files cleaned");
        })
        .catch((error: unknown) => app.log.error({ error }, "Private file cleanup failed"));
    void clean();
    const timer = setInterval(() => void clean(), 24 * 60 * 60 * 1000);
    timer.unref();
    app.addHook("onClose", async () => {
      clearInterval(timer);
    });
  }
}
