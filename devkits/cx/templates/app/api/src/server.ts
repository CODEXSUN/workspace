import { type Database, type FastifyInstance, startServer } from "@codexsun/framework";
import { platformMigrations, registerPlatform } from "@codexsun/platform";
import { appMigrations, appSeeds, registerModules } from "./modules/index.ts";

// One port for API + web. Platform: sign-in (/api/auth/*) and desk users from .env.
// Modules (pnpm cx make module) are listed in ./modules/index.ts. Their sample data (seeds) runs once, never in production.
await startServer({
  root: new URL("../../", import.meta.url),
  migrations: {
    ...platformMigrations,
    ...appMigrations,
    ...(process.env.NODE_ENV === "production" ? {} : appSeeds),
  },
  register: async (app: FastifyInstance, db: Database) => {
    await registerPlatform(app, db);
    await registerModules(app, db);
  },
});
