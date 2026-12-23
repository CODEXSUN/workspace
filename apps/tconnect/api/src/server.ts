import { type Database, type FastifyInstance, startServer } from "@codexsun/framework";
import { platformMigrations, registerPlatform } from "@codexsun/platform";
import { appMigrations, registerModules } from "./modules/index.ts";

// One port for API + web. Platform: sign-in (/api/auth/*) and desk users from .env.
// Modules (pnpm cx make module) are listed in ./modules/index.ts.
await startServer({
  root: new URL("../../", import.meta.url),
  migrations: { ...platformMigrations, ...appMigrations },
  register: async (app: FastifyInstance, db: Database) => {
    await registerPlatform(app, db);
    await registerModules(app, db);
  },
});
