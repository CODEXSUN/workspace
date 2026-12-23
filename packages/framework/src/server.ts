import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import { createApp } from "./app.ts";
import { createDatabase, type Database, ensureDatabase, pingDatabase } from "./database.ts";
import { loadEnv } from "./env.ts";
import { registerHealth } from "./health.ts";
import { type Migration, runMigrations } from "./migrations.ts";

export type StartServerOptions = {
  /** Optional override; by default the name comes from APP_NAME in .env. */
  name?: string;
  /** The app root folder URL (holds package.json and dist/web), e.g. new URL("../../", import.meta.url). */
  root: URL;
  migrations?: Record<string, Migration>;
  /** Register the app's own routes. */
  register?: (app: FastifyInstance, db: Database) => void | Promise<void>;
};

/**
 * One start sequence for every app (pattern from cxapp): DB check → migrations → app → health → listen,
 * with graceful shutdown. API and web share one port.
 */
export async function startServer({
  name: nameOverride,
  root,
  migrations = {},
  register,
}: StartServerOptions) {
  const pkg = JSON.parse(readFileSync(new URL("package.json", root), "utf8")) as {
    version: string;
  };
  const env = loadEnv();
  const name = nameOverride ?? env.APP_NAME;

  try {
    await ensureDatabase(env);
  } catch (error) {
    console.error(
      `  x ${name}: database ${env.DB_HOST}:${env.DB_PORT} unreachable: ${(error as Error).message}`,
    );
    process.exit(1);
  }
  const db = createDatabase(env);
  if (!(await pingDatabase(db))) {
    console.error(`  x ${name}: database ${env.DB_NAME} not ready`);
    process.exit(1);
  }
  const ran = await runMigrations(db, migrations);

  const app = await createApp({
    env,
    name,
    version: pkg.version,
    webDist: fileURLToPath(new URL("dist/web", root)),
  });
  registerHealth(app, db, pkg.version);
  await register?.(app, db);
  app.addHook("onClose", async () => {
    await db.destroy();
  });

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      void app.close().then(() => process.exit(0));
    });
  }

  await app.listen({ host: env.HOST, port: env.PORT });
  console.info(
    `  ok ${name} ${pkg.version} ready: http://${env.HOST}:${env.PORT} (db ${env.DB_NAME}, migrations run: ${ran.length})`,
  );
  return { app, db, env };
}
