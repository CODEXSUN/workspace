import { startServer } from "@codexsun/framework";
import { platformMigrations, registerPlatform } from "@codexsun/platform";

// One port for API + web. Platform gives sign-in (/api/auth/*) and the desk users from .env.
// Add this app's own migrations after platformMigrations, and its routes in register.
await startServer({
  root: new URL("../../", import.meta.url),
  migrations: platformMigrations,
  register: registerPlatform,
});
