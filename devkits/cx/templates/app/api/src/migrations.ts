import type { Migration } from "@codexsun/framework";
import { firmScopeMigrations, platformMigrations } from "@codexsun/platform";
import { appMigrations, appSeeds } from "./modules/index.ts";

/**
 * Every migration of this app, in run order: platform (cx_…), then the app's modules, then sample data (seeds,
 * never in production). The server runs the pending ones at start; `pnpm db …` runs the same list by hand.
 */
export const migrations: Record<string, Migration> = {
  ...platformMigrations,
  ...appMigrations,
  ...firmScopeMigrations(appModules),
  ...(process.env.NODE_ENV === "production" ? {} : appSeeds),
};
