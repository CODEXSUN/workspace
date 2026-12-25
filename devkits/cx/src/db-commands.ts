import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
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
};

export const isDbCommand = (name: string | undefined) => Boolean(name && name in COMMANDS);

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
  const result = spawnSync(process.execPath, [script, COMMANDS[command] as string, ...rest], {
    cwd: appRoot,
    stdio: "inherit",
  });
  process.exitCode = result.status ?? 1;
  // Keep cx.app.json in step with .env, so a later `cx make app --force` writes the same prefix.
  if (command === "db:prefix" && result.status === 0 && rest[0]) {
    const manifestPath = join(appRoot, "cx.app.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { prefix?: string };
    manifest.prefix = normalizePrefix(rest[0]);
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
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
