import { type Database, type FastifyInstance, startServer } from "@codexsun/framework";
import { platformMigrations, registerPlatform } from "@codexsun/platform";
import { appMigrations, appModules, appSeeds } from "./modules/index.ts";

// One port for API + web. The platform gives sign-in (/api/auth/*), desk users from .env, roles and
// permissions, and the history of every record (/api/activity). Modules (pnpm cx make module) are listed in
// ./modules/index.ts; their sample data (seeds) runs once, never in production.
await startServer({
  root: new URL("../../", import.meta.url),
  migrations: {
    ...platformMigrations,
    ...appMigrations,
    ...(process.env.NODE_ENV === "production" ? {} : appSeeds),
  },
  register: (app: FastifyInstance, db: Database) => registerPlatform(app, db, appModules),
});
