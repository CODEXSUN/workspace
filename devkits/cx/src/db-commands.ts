import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { root } from "./core/paths.ts";
import { fail, slug } from "./core/text.ts";
import { watchMigrations } from "./migration-watch.ts";

/** cx command → the app's own database script (api/src/db.ts), which knows the app's migrations. */
const COMMANDS: Record<string, string> = {
  migrate: "migrate",
  "migrate:status": "status",
  "migrate:accept": "accept",
  "migrate:watch": "watch",
  "migrate:rollback": "rollback",
  "migrate:fresh": "fresh",
  "db:prefix": "prefix",
  "db:reference": "reference",
  "db:compare": "compare",
};

export const isDbCommand = (name: string | undefined) => Boolean(name && name in COMMANDS);

type CompareEntity = { slug: string; order?: number; lineOf?: string };
type CompareManifest = { allowedTables?: unknown; entities?: unknown };

export function compareMigrationPlan(appSlug: string, config: CompareManifest) {
  if (!Array.isArray(config.entities)) return [];
  const entities = config.entities.filter(
    (entity): entity is CompareEntity =>
      Boolean(entity) &&
      typeof entity === "object" &&
      "slug" in entity &&
      typeof entity.slug === "string" &&
      "order" in entity &&
      Number.isInteger(entity.order),
  );
  const bySlug = new Map(entities.map((entity) => [entity.slug, entity]));
  const depthOf = (entity: CompareEntity, seen = new Set<string>()): number => {
    if (!entity.lineOf || seen.has(entity.slug)) return 0;
    const parent = bySlug.get(entity.lineOf);
    if (!parent) return 0;
    seen.add(entity.slug);
    return depthOf(parent, seen) + 1;
  };
  const byDepth = new Map<number, string[][]>();
  for (const entity of entities) {
    const prefix = `${String(entity.order).padStart(3, "0")}_${appSlug}_${entity.slug.replaceAll("-", "_")}`;
    const chain = [prefix];
    const depth = depthOf(entity);
    byDepth.set(depth, [...(byDepth.get(depth) ?? []), chain]);
  }
  return [...byDepth.entries()].sort(([left], [right]) => left - right).map(([, chains]) => chains);
}

/** pnpm cx migrate <app> … : runs `node api/src/db.ts <command> …` in the app folder. */
export function runDbCommand(command: string, appName: string, rest: string[]) {
  const appSlug = slug(appName);
  const appRoot = join(root, "apps", appSlug);
  const script = join(appRoot, "api/src/db.ts");
  if (command === "migrate:watch") {
    const changed = watchMigrations(appRoot);
    console.log(
      `${appSlug}: set source markers in ${changed} migration file(s). Review and commit the changes.`,
    );
    return;
  }
  if (!existsSync(script))
    fail(
      `apps/${appSlug}/api/src/db.ts is missing. Refresh the app: pnpm cx make app ${appSlug} --force`,
    );
  const extraArgs: string[] = [];
  if (command === "db:compare" && !rest.includes("--list-leftovers")) {
    const manifestPath = join(appRoot, "cx.app.json");
    if (existsSync(manifestPath)) {
      const config = JSON.parse(readFileSync(manifestPath, "utf8")) as {
        allowedTables?: unknown;
        entities?: unknown;
      };
      if (config.allowedTables !== undefined) {
        if (
          !Array.isArray(config.allowedTables) ||
          config.allowedTables.some((name) => typeof name !== "string")
        )
          fail(`${manifestPath}: allowedTables must be an array of table names.`);
        for (const name of config.allowedTables as string[]) extraArgs.push("--allow-table", name);
      }
      const plan = compareMigrationPlan(appSlug, config as CompareManifest);
      if (plan.length) extraArgs.push("--compare-plan", JSON.stringify(plan));
    }
  }
  const result = spawnSync(
    process.execPath,
    [script, COMMANDS[command] as string, ...rest, ...extraArgs],
    {
      cwd: appRoot,
      stdio: "inherit",
    },
  );
  process.exitCode = result.status ?? 1;
  // Keep cx.app.json in step with .env, so a later `cx make app --force` writes the same prefix.
  if (command === "db:prefix" && result.status === 0 && rest[0]) {
    const manifestPath = join(appRoot, "cx.app.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { prefix?: string };
    manifest.prefix = normalizePrefix(rest[0]);
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  }
}

/** `pnpm cx db:compare --list-leftovers`: inspect all configured apps; this command never drops databases. */
export function listCompareLeftovers() {
  const appsDir = join(root, "apps");
  const appNames = readdirSync(appsDir, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && existsSync(join(appsDir, entry.name, "api/src/db.ts")),
    )
    .map((entry) => entry.name)
    .sort();
  if (!appNames.length) {
    console.log("No app database commands found.");
    return;
  }
  for (const appName of appNames) {
    console.log(`${appName}:`);
    runDbCommand("db:compare", appName, ["--list-leftovers"]);
    if (process.exitCode) return;
  }
}

/** "tl", "tl_" → "tl_"; "none" or "" → "" (plain table names). 2–3 letters, never cx. */
export function normalizePrefix(value: string): string {
  const text = value.trim().toLowerCase().replace(/_$/u, "");
  if (text === "" || text === "none") return "";
  if (!/^[a-z]{2,3}$/u.test(text) || text === "cx")
    fail(`Prefix "${value}": 2 or 3 letters (tl, tc …), not cx, or none for plain table names.`);
  return `${text}_`;
}

/** Asks for the table prefix when cx make app was not given --prefix (Enter = no prefix). */
export async function askPrefix(appSlug: string): Promise<string> {
  if (!process.stdin.isTTY) return "";
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await prompt.question(
      `Table prefix for ${appSlug} (2–3 letters, e.g. ${appSlug.slice(0, 2)}; Enter for none): `,
    );
    return normalizePrefix(answer);
  } finally {
    prompt.close();
  }
}
