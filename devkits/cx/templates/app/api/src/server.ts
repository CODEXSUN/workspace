import { appRoot, type Database, type FastifyInstance, startServer } from "@codexsun/framework";
import { registerPlatform } from "@codexsun/platform";
import { migrations } from "./migrations.ts";
import { appModules } from "./modules/index.ts";

// One port for API + web. The platform gives sign-in (/api/auth/*), desk users from .env, roles and
// permissions, and the history of every record (/api/activity). Modules (pnpm cx make module) are listed in
// ./modules/index.ts. Pending migrations run at start; roll back with `pnpm db rollback`.
await startServer({
  root: appRoot(import.meta.url),
  migrations,
  register: (app: FastifyInstance, db: Database) => registerPlatform(app, db, appModules),
});
