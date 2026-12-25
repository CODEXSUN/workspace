#!/usr/bin/env node
// Create a buildable worktree for the root and its nested repositories.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { configuredPorts, createWorktreeEnv, envEntries, rewriteWebConfig } from "./worktree-env.mjs";

const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
function option(name) {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`Missing value for ${name}`);
  args.splice(index, 2);
  return value;
}
const root = resolve(option("--root") ?? defaultRoot);
const extra = option("--apps")?.split(",").map(a => a.trim()).filter(Boolean);
const worktreeRoot = join(root, "worktree");
const BASE = [".", "packages/ui", "cxserver"];
const STACKS = {
  cxserver: [], texlabs: ["apps/texlabs"], tconnect: ["apps/tconnect", "devkits/uiux"], coditz: ["devkits/coditz"],
};
const git = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const read = path => readFileSync(path, "utf8");
const envPath = path => join(path, ".env");
const entriesAt = path => existsSync(envPath(path)) ? envEntries(read(envPath(path))) : new Map();
const dbAt = path => entriesAt(path).get("DB_NAME")?.value;
const configPaths = path => ["web/vite.config.ts", "vite.config.ts"].map(p => join(path, p)).filter(existsSync);
const skipped = new Set([".git", "node_modules", "dist", "build", ".pnpm", ".cache"]);

function directories(path) {
  if (!existsSync(path)) return [];
  return readdirSync(path, { withFileTypes: true }).filter(e => e.isDirectory() && !skipped.has(e.name)).map(e => e.name);
}
function knownRepos() {
  const candidates = [...BASE, ...Object.values(STACKS).flat(), ...(extra ?? [])];
  for (const group of ["apps", "devkits", "packages"]) {
    for (const dir of directories(join(root, group))) candidates.push(`${group}/${dir}`);
  }
  return [...new Set(candidates)].filter(repo => existsSync(join(root, repo, ".git")));
}
function reposFor(name) {
  const apps = extra ?? STACKS[name];
  if (!apps) throw new Error(`Unknown worktree '${name}'. Known: ${Object.keys(STACKS).join(", ")} (or use --apps)`);
  for (const app of apps) {
    const rel = relative(root, resolve(root, app));
    if (isAbsolute(app) || rel === ".." || rel.startsWith(".." + sep) || !existsSync(join(root, app, ".git")))
      throw new Error(`${app} is not a repo in the workspace`);
  }
  return [...new Set([...BASE, ...apps])];
}
function targetFor(dest, repo) { return repo === "." ? dest : join(dest, repo); }

// Read only .env files and known Vite configs. Never print their contents.
function usedPorts() {
  const used = new Set();
  const collect = path => {
    for (const [, port] of configuredPorts(entriesAt(path))) used.add(port);
    for (const file of configPaths(path)) {
      const text = read(file);
      for (const m of text.matchAll(/\bport\s*:\s*(\d+)(\s*\+\s*1)?|https?:\/\/(?:127\.0\.0\.1|localhost):(\d+)/g))
        used.add(m[3] ? Number(m[3]) : Number(m[1]) + (m[2] ? 1 : 0));
    }
  };
  for (const repo of knownRepos()) collect(join(root, repo));
  function walk(path, depth) {
    collect(path);
    if (depth) for (const dir of directories(path)) {
      // Only repo folders and their parents can contain a copied .env.
      if (depth === 5 || ["apps", "devkits", "packages"].includes(dir) || existsSync(join(path, dir, ".git")))
        walk(join(path, dir), depth - 1);
    }
  }
  for (const dir of directories(worktreeRoot)) walk(join(worktreeRoot, dir), 5);
  return used;
}
async function add(name) {
  const branch = `worktree/${name}`, dest = join(worktreeRoot, name), used = usedPorts();
  for (const repo of reposFor(name)) {
    const source = join(root, repo), target = targetFor(dest, repo);
    if (!existsSync(join(target, ".git"))) {
      mkdirSync(dirname(target), { recursive: true });
      const exists = git(source, ["branch", "--list", branch]) !== "";
      git(source, ["worktree", "add", target, ...(exists ? [branch] : ["-b", branch])]);
      console.log(`  + ${repo} → ${target} (${branch})`);
    } else console.log(`  = ${repo} already there`);
    const to = envPath(target), plan = await createWorktreeEnv(envPath(source), to, name, used);
    if (plan.kind === "existing") {
      if (plan.shared) console.warn(`  WARNING: ${to}:${plan.entry.line} DB_NAME SHARES MAIN DATABASE (${plan.entry.value}); change this line to a worktree database.`);
      continue;
    }
    if (plan.kind === "missing") continue;
    console.log(`    created ${to}${plan.values.has("DB_NAME") ? ` (DB_NAME=${plan.values.get("DB_NAME")})` : ""}`);
    for (const file of configPaths(target)) {
      const before = read(file), after = await rewriteWebConfig(before, plan.ports, used);
      if (after !== before) { writeFileSync(file, after); console.log(`    updated ports in ${file}`); }
    }
  }
  console.log(`\nNext: cd worktree\\${name} && pnpm install && pnpm -r --if-present typecheck`);
  console.log("Start the app to create its database and run migrations. Platform apps seed the first desk logins from the SA/ADMIN/USER settings in .env on first start.");
}
function remove(name) {
  const dest = join(worktreeRoot, name);
  if (!existsSync(dest)) throw new Error(`Worktree '${name}' does not exist`);
  const repos = knownRepos().filter(repo => existsSync(join(targetFor(dest, repo), ".git"))).reverse();
  for (const repo of repos) {
    const db = dbAt(targetFor(dest, repo));
    if (db) console.log(`  ${repo}: database ${db} is kept`);
  }
  for (const repo of repos) {
    git(join(root, repo), ["worktree", "remove", "--force", targetFor(dest, repo)]);
    console.log(`  - ${repo}`);
  }
  console.log(`Removed. Branches worktree/${name} are kept; merge them before deleting them.`);
}
function list() {
  for (const name of directories(worktreeRoot)) {
    for (const repo of knownRepos()) {
      const target = targetFor(join(worktreeRoot, name), repo);
      if (!existsSync(join(target, ".git"))) continue;
      const entries = entriesAt(target), db = entries.get("DB_NAME")?.value;
      const ports = configuredPorts(entries).map(([key, port]) => `${key}=${port}`).join(" ");
      const shared = db && db.toLowerCase() === dbAt(join(root, repo))?.toLowerCase();
      console.log(`${name} / ${repo}: ${db ? `DB_NAME=${db}` : "no DB_NAME"} ${ports}${shared ? " SHARES MAIN DATABASE" : ""}`);
    }
  }
}

try {
  const [command, name] = args;
  if (command === "list") list();
  else if (["add", "remove"].includes(command) && name && /^[a-z0-9][a-z0-9_-]*$/i.test(name)) {
    if (command === "add") await add(name);
    else remove(name);
  } else throw new Error("Usage: pnpm wt add <name> [--apps apps/a,apps/b] [--root <workspace>] | wt list | wt remove <name>");
} catch (error) {
  console.error(`wt: ${error.message}`);
  process.exitCode = 1;
}
