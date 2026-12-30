import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { stub, writePlan } from "./core/files.ts";
import { root } from "./core/paths.ts";
import { fail, slug, snake } from "./core/text.ts";
import type { AppConfig } from "./core/types.ts";
import { moduleRegistry } from "./make-module.ts";

/** cx make migration <app> <m> <name>: the only way to change a module's table later. */

/**
 * cx make migration <app> <module> <name>: the only way to change a module's table after its first migration ran.
 * Writes api/src/modules/<m>/migrations/NNN_<name>.ts and lists it in the registry (never edit the registry by hand).
 */
export async function makeMigration(
  appName: string,
  moduleName: string,
  name: string,
  options: { dryRun: boolean; force: boolean },
) {
  const appSlug = slug(appName);
  const moduleSlug = slug(moduleName);
  const appRoot = join(root, "apps", appSlug);
  const configPath = join(appRoot, "cx.app.json");
  if (!existsSync(configPath)) fail(`App ${appSlug} does not exist.`);
  const config = JSON.parse(await readFile(configPath, "utf8")) as AppConfig;
  const entity = config.entities.find((item) => item.slug === moduleSlug && item.kind === "module");
  if (!entity)
    fail(`Module ${moduleSlug} is not in ${appSlug}. Make it first: pnpm cx make module …`);
  const step = snake(name);
  if (!/^[a-z][a-z0-9_]*$/u.test(step)) fail("Migration name: words like add_gst_no.");
  entity.migrations ??= [];
  const file = `${String(entity.migrations.length + 2).padStart(3, "0")}_${step}`;
  entity.migrations.push(file);
  const plan = new Map<string, string>();
  const modulePath = `${entity.group ? `${entity.group}/` : ""}${moduleSlug}`;
  plan.set(
    join(appRoot, "api/src/modules", modulePath, "migrations", `${file}.ts`),
    await stub(appRoot, "module", "migration-change", {
      TABLE: entity.table ?? snake(moduleSlug),
      STEP: file,
      ENTITY_SLUG: moduleSlug,
    }),
  );
  plan.set(
    join(appRoot, "api/src/modules/index.ts"),
    await moduleRegistry(appRoot, appSlug, config),
  );
  plan.set(configPath, `${JSON.stringify(config, null, 2)}\n`);
  await writePlan(plan, options.dryRun, options.force, join(appRoot, ".cx/generated.json"));
  if (!options.dryRun)
    console.log(
      `migration ${file} for ${moduleSlug}: add the columns, update the contract (field.*), list and form, then restart.`,
    );
}
