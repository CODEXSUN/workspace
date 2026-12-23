import type { Database, FastifyInstance } from "@codexsun/framework";
import { authMigrations } from "./auth/migrations.ts";
import { registerAuth } from "./auth/routes.ts";
import { seedDeskUsers } from "./auth/seed.ts";

export { requireUser } from "./auth/guard.ts";
export { authMigrations } from "./auth/migrations.ts";
export { hashPassword, verifyPassword } from "./auth/passwords.ts";
export { type AuthUserView, currentUser, registerAuth, SESSION_COOKIE } from "./auth/routes.ts";
export { seedDeskUsers } from "./auth/seed.ts";

/** All platform migrations, run before the app's own. */
export const platformMigrations = { ...authMigrations };

/** Sign-in API + default desk users from .env. Pass to startServer({ register }). */
export async function registerPlatform(app: FastifyInstance, db: Database): Promise<void> {
  await registerAuth(app, db, { secure: process.env.NODE_ENV === "production" });
  const created = await seedDeskUsers(db);
  if (created.length) app.log.info(`platform: created desk users ${created.join(", ")}`);
}
