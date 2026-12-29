import { existsSync, readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { walk, writePlan } from "./core/files.ts";
import { root, templateRoot } from "./core/paths.ts";
import { fail, render, slug, title } from "./core/text.ts";
import type { AppConfig } from "./core/types.ts";
import { askPrefix, normalizePrefix } from "./db-commands.ts";
import { moduleRegistry } from "./make-module.ts";
import { webRoutes } from "./make-page.ts";

/** cx make app <app>: a standalone app from templates/app (server, web, site, login, desks). */

/**
 * Logos come from designer/: the app's own folder (designer/<app> or --logo <folder>) when it has logo.svg,
 * otherwise the Codexsun default in designer/cx. A missing logo-dark.svg / favicon.svg falls back to logo.svg.
 */
export function logoPlan(appSlug: string, logoFolder: string | undefined) {
  const designer = join(root, "designer");
  const custom = join(designer, logoFolder ?? appSlug);
  const source = existsSync(join(custom, "logo.svg")) ? custom : join(designer, "cx");
  if (!existsSync(join(source, "logo.svg")))
    fail(`No logo.svg in ${source}. Add designer/cx/logo.svg (the default).`);
  const pick = (file: string) =>
    existsSync(join(source, file)) ? join(source, file) : join(source, "logo.svg");
  return {
    source,
    custom: source === custom,
    files: {
      "logo.svg": pick("logo.svg"),
      "logo-dark.svg": pick("logo-dark.svg"),
      "favicon.svg": pick("favicon.svg"),
    },
  };
}

// Ports browsers refuse (Chrome/Firefox unsafe list above 1023) and ports Windows keeps for itself.
export const BLOCKED_PORTS = new Set([
  1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669,
  6679, 6697, 10080,
]);

export const RESERVED_PORTS: Record<number, string> = {
  3400: "cxserver",
  3401: "cxserver web:dev",
  4599: "dootz app-server",
  5000: "coditz web",
  5020: "uiux gallery",
  5040: "Windows Connected Devices service",
  5500: "coditz api",
};

/** Port must be a whole number 1024–65535, not browser-blocked, not reserved, and not used by another app (or its port+1). */
export function validatePort(appSlug: string, port: number) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    fail(`Port must be a whole number from 1024 to 65535 (got ${port}).`);
  if (BLOCKED_PORTS.has(port) || BLOCKED_PORTS.has(port + 1))
    fail(`Port ${port} (or ${port + 1} for web:dev) is blocked by browsers. Pick another.`);
  for (const p of [port, port + 1])
    if (RESERVED_PORTS[p]) fail(`Port ${p} is used by ${RESERVED_PORTS[p]}. Pick another.`);
  const appsDir = join(root, "apps");
  for (const other of existsSync(appsDir) ? readdirSync(appsDir) : []) {
    if (other === appSlug) continue;
    const config = join(appsDir, other, "cx.app.json");
    if (!existsSync(config)) continue;
    const used = (JSON.parse(readFileSync(config, "utf8")) as { port?: number }).port;
    if (used !== undefined && Math.abs(used - port) <= 1)
      fail(
        `Port ${port} clashes with app ${other} (port ${used}, web:dev ${used + 1}). Next free: ${nextFreePort()}.`,
      );
  }
}

export function nextFreePort() {
  const used = new Set<number>(Object.keys(RESERVED_PORTS).map(Number));
  const appsDir = join(root, "apps");
  for (const other of existsSync(appsDir) ? readdirSync(appsDir) : []) {
    const config = join(appsDir, other, "cx.app.json");
    if (existsSync(config))
      used.add((JSON.parse(readFileSync(config, "utf8")) as { port: number }).port);
  }
  for (let port = 5080; port < 6000; port += 10)
    if (![port, port + 1].some((p) => used.has(p) || BLOCKED_PORTS.has(p))) return port;
  return 0;
}

export async function makeApp(
  name: string,
  options: { port: number; dryRun: boolean; force: boolean; logo?: string; prefix?: string },
) {
  const appSlug = slug(name);
  validatePort(appSlug, options.port);
  const appRoot = join(root, "apps", appSlug);
  const manifestPath = join(appRoot, "cx.app.json");
  const existing = existsSync(manifestPath)
    ? (JSON.parse(await readFile(manifestPath, "utf8")) as AppConfig & { generatedBy?: string })
    : undefined;
  // Table prefix (DB_PREFIX): --prefix, else the one the app already has, else asked (Enter = plain names).
  const prefix =
    options.prefix !== undefined
      ? normalizePrefix(options.prefix)
      : (existing?.prefix ?? (options.dryRun ? "" : await askPrefix(appSlug)));
  const values = {
    DB_PREFIX: prefix,
    APP_NAME: title(appSlug),
    APP_SLUG: appSlug,
    PORT: options.port,
    VERSION: "1.0.1",
    DESCRIPTION: `A Codexsun app scaffold for ${title(appSlug)}.`,
    USAGE:
      "Copy .env.example to .env, then run `pnpm dev` from this app directory (API + web on one port).",
    DATE: new Date().toISOString().slice(0, 10),
    RELEASE_TIMESTAMP: releaseTimestamp(),
  };
  const plan = new Map<string, string>();
  for (const file of await walk(join(templateRoot, "app"))) {
    const path = relative(join(templateRoot, "app"), file);
    if (path.endsWith("_template.md")) continue;
    const posix = path.replaceAll("\\", "/");
    // Files the app owns after creation are never overwritten: generated routes and the quotes list.
    // generated/routes.tsx is rendered from cx.app.json below (same renderer as make module/page).
    if (posix === "web/src/generated/routes.tsx") continue;
    const owned = ["web/src/data/quotes.json"];
    if (owned.includes(posix) && existsSync(join(appRoot, path))) continue;
    // Dot-files are stored without the dot in the template (env.example → .env.example).
    const target = posix === "env.example" ? ".env.example" : path;
    plan.set(join(appRoot, target), render(await readFile(file, "utf8"), values));
  }
  const logos = logoPlan(appSlug, options.logo);
  for (const [file, from] of Object.entries(logos.files)) {
    const target = join(appRoot, "web/src/public/logo", file);
    // Keep a logo the app already has (a custom one set later is never overwritten).
    if (existsSync(target)) continue;
    plan.set(target, await readFile(from, "utf8"));
  }
  console.log(
    `logos: ${logos.custom ? "custom" : "default (cx)"} from ${relative(root, logos.source)}`,
  );
  const skills =
    "# Skills\n\n- [ListPage](patterns/list-page.md)\n- [UpsertForm](patterns/upsert-form.md)\n- All UI parts (by UI ID): packages/ui/assist/SKILLS.md · find one: `pnpm cx ui find <ID or name>`\n- New app walkthrough: mcp/docs/05-tools/new-app.md\n";
  plan.set(join(appRoot, "assist/SKILLS.md"), skills);
  for (const pattern of ["list-page", "upsert-form"]) {
    const source = join(root, `packages/ui/assist/patterns/${pattern}.md`);
    plan.set(join(appRoot, `assist/patterns/${pattern}.md`), await readFile(source, "utf8"));
  }
  if (!existing) {
    plan.set(
      manifestPath,
      `${JSON.stringify({ generatedBy: "cx", name: appSlug, port: options.port, prefix, entities: [] }, null, 2)}\n`,
    );
  } else if (options.force) {
    const manifest = existing;
    // The app's own modules stay registered: the registry is built from cx.app.json, never from the template.
    plan.set(
      join(appRoot, "api/src/modules/index.ts"),
      await moduleRegistry(appRoot, appSlug, manifest),
    );
    plan.set(
      manifestPath,
      `${JSON.stringify({ ...manifest, generatedBy: "cx", port: options.port, prefix }, null, 2)}\n`,
    );
  }
  // cx owns the menu routes: always rendered from the app's entities (none for a new app).
  plan.set(
    join(appRoot, "web/src/generated/routes.tsx"),
    await webRoutes(existing ?? { name: appSlug, port: options.port, prefix, entities: [] }),
  );
  const workspacePath = join(root, "pnpm-workspace.yaml");
  const workspace = await readFile(workspacePath, "utf8");
  if (!/^\s*- apps\/\*/mu.test(workspace))
    plan.set(workspacePath, `${workspace.trimEnd()}\n  - apps/*\n`);
  await writePlan(plan, options.dryRun, options.force, join(appRoot, ".cx/generated.json"));
  if (!existing) console.log(`First commit subject: #1 - Initialize ${values.APP_NAME}`);
}

function releaseTimestamp(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hour = date.getHours();
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${year}-${month}-${day} ${hour % 12 || 12}:${minute} ${hour >= 12 ? "pm" : "am"}`;
}
