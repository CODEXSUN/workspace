#!/usr/bin/env node
// Create a buildable worktree for the root and its nested repositories.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { configuredPorts, createWorktreeEnv, envEntries, hasFixedWebPort } from "./worktree-env.mjs";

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
  ecommerce: ["apps/ecommerce"],
  billing: ["apps/billing"],
  logic3s: ["apps/logic3s"],
  digiter: ["apps/digiter"],
  cxship: ["devkits/cxship"], imerge: ["devkits/imerge", "devkits/coditz"],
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
    for (const file of configPaths(target))
      if (hasFixedWebPort(read(file))) console.warn(`  WARNING: ${file}: web:dev here still talks to the main server`);
  }
  console.log(`\nNext: cd worktree\\${name} && pnpm install && pnpm -r --if-present typecheck`);
  console.log("Start the app to create its database and run migrations. Platform apps seed the first desk logins from the SA/ADMIN/USER settings in .env on first start.");
}
// Files git does not show, but which nobody can make again.
function privateFiles(dir, found = [], top = dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === ".private-backup") found.push(relative(top, path));
      else if (e.name !== "node_modules" && e.name !== ".git") privateFiles(path, found, top);
    } else if (/\.(sql|dump|bak|pfx|p12|pem|key)$/i.test(e.name)) found.push(relative(top, path));
  }
  return found;
}
const commonDir = path => resolve(git(path, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).toLowerCase();
const ownRepos = dest => knownRepos().filter(repo => {
  const target = targetFor(dest, repo);
  if (!existsSync(join(target, ".git"))) return false;
  try { return commonDir(target) === commonDir(join(root, repo)); } catch { return false; }
}).reverse();
// Why a worktree must stay. Empty = it can go.
function reasonsToKeep(name) {
  const dest = join(worktreeRoot, name), reasons = [];
  let tracked = new Set();
  for (const repo of ownRepos(dest)) {
    const target = targetFor(dest, repo);
    const own = repo === "." ? ownRepos(dest).filter(r => r !== ".") : [];
    const unsaved = git(target, ["status", "--porcelain", "--untracked-files=normal"]).split("\n").map(l => l.replace(/^.{1,2}\s+/, "").replace(/"/g, ""))
      .filter(p => p && p !== "pnpm-lock.yaml" && !(repo === "packages/ui" && GENERATED.has(p)) && !own.some(r => r === p.replace(/\/$/, "") || r.startsWith(p)));
    if (unsaved.length) reasons.push(`${repo}: ${unsaved.length} unsaved (${unsaved.slice(0, 3).join(", ")})`);
    if (!git(join(root, repo), ["branch", "--list", "main"])) reasons.push(`${repo}: no main to compare`);
    else {
      const ahead = Number(git(target, ["rev-list", "--count", "main..HEAD"]));
      if (ahead) reasons.push(`${repo}: ${ahead} commits not in main`);
    }
    for (const p of git(target, ["ls-files", "--", "*.sql", "*.pem", "*.key", "*.pfx"]).split("\n")) if (p) tracked.add(join(repo, p));
  }
  const priv = privateFiles(dest).filter(p => !tracked.has(p));
  if (priv.length) reasons.push(`private or backup files: ${priv.slice(0, 3).join(", ")}`);
  if (!reasons.length) {
    // Windows refuses to rename a folder a program works in.
    try { renameSync(dest, dest + ".try"); renameSync(dest + ".try", dest); } catch { reasons.push("a program runs in it"); }
  }
  return reasons;
}
const lastUse = name => Math.max(...ownRepos(join(worktreeRoot, name)).map(repo => {
  const gitDir = git(targetFor(join(worktreeRoot, name), repo), ["rev-parse", "--absolute-git-dir"]);
  return statSync(join(gitDir, "logs/HEAD")).mtimeMs;
}));
function clean(yes) {
  const keep = new Set([...Object.keys(STACKS), ...(option("--keep")?.split(",") ?? [])]);
  let gone = 0, stay = 0;
  for (const name of directories(worktreeRoot)) {
    if (!ownRepos(join(worktreeRoot, name)).length) { console.log(`  stays  ${name}: not a worktree of ours, look by hand`); stay++; continue; }
    const reasons = keep.has(name) ? ["main folder of the app, or named with --keep"] : Date.now() - lastUse(name) < 3 * 3600e3 ? ["used in the last 3 hours"] : reasonsToKeep(name);
    if (reasons.length) { console.log(`  stays  ${name}: ${reasons.join("; ")}`); stay++; continue; }
    try { if (yes) remove(name, true); else console.log(`  free   ${name}`); gone++; }
    catch (error) { console.log(`  stays  ${name}: ${error.message.split("\n")[0]}`); stay++; }
  }
  console.log(`${gone} ${yes ? "removed" : "can go"}, ${stay} stay. Branches and databases are kept.${yes ? "" : " Remove them with: pnpm worktree clean --yes"}`);
}
function remove(name, checked = false) {
  const dest = join(worktreeRoot, name);
  if (!existsSync(dest)) throw new Error(`Worktree '${name}' does not exist`);
  const reasons = checked ? [] : reasonsToKeep(name);
  if (reasons.length) throw new Error(`'${name}' stays: ${reasons.join("; ")}. Commit and merge first.`);
  const repos = ownRepos(dest);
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
// Shared code that every app uses. An old copy here shows old faults in a new app.
const SHARED = [".", "packages/ui"];
const GENERATED = new Set(["assist/props.json"]);
function sharedState(source, target) {
  const main = git(source, ["rev-parse", "main"]);
  // A separate clone does not know this commit: say so instead of stopping the whole list.
  try { git(target, ["cat-file", "-e", main]); } catch { return null; }
  return {
    main,
    behind: Number(git(target, ["rev-list", "--count", `HEAD..${main}`])),
    ahead: Number(git(target, ["rev-list", "--count", `${main}..HEAD`])),
    changed: git(target, ["diff", "--name-only", "HEAD"]).split("\n").filter(Boolean),
  };
}
/** Bring the shared code of a worktree to main. Only a plain fast-forward; own work is never touched. */
function sync(name) {
  const dest = join(worktreeRoot, name);
  if (!existsSync(dest)) throw new Error(`Worktree '${name}' does not exist`);
  let updated = 0;
  for (const repo of SHARED) {
    const target = targetFor(dest, repo);
    if (!existsSync(join(target, ".git"))) continue;
    const state = sharedState(join(root, repo), target);
    if (!state) { console.warn(`  ! ${repo} is a separate copy and cannot be compared with main.`); process.exitCode = 1; continue; }
    if (!state.behind) { console.log(`  = ${repo} is up to date`); continue; }
    const own = state.changed.filter(file => !(repo === "packages/ui" && GENERATED.has(file)));
    if (state.ahead || own.length) {
      const why = [state.ahead && `${state.ahead} own commits`, own.length && `unsaved: ${own.join(", ")}`].filter(Boolean).join("; ");
      console.warn(`  ! ${repo} is ${state.behind} behind main and was NOT updated (${why}). Merge main there yourself.`);
      process.exitCode = 1;
      continue;
    }
    if (state.changed.length) git(target, ["checkout", "--", ...state.changed]);
    git(target, ["merge", "--ff-only", state.main]);
    console.log(`  + ${repo} updated, ${state.behind} commits from main`);
    updated++;
  }
  if (updated) console.log(`\nNext: cd worktree\\${name} && pnpm install && pnpm --filter @codexsun/ui build, then build the app and restart it.`);
}
function list() {
  for (const name of directories(worktreeRoot)) {
    for (const repo of knownRepos()) {
      const target = targetFor(join(worktreeRoot, name), repo);
      if (!existsSync(join(target, ".git"))) continue;
      const entries = entriesAt(target), db = entries.get("DB_NAME")?.value;
      const ports = configuredPorts(entries).map(([key, port]) => `${key}=${port}`).join(" ");
      const shared = db && db.toLowerCase() === dbAt(join(root, repo))?.toLowerCase();
      const state = SHARED.includes(repo) ? sharedState(join(root, repo), target) : undefined;
      const old = state === null ? " SEPARATE COPY: cannot be compared with main" : state?.behind ? ` OLD: ${state.behind} behind main, run pnpm worktree sync ${name}` : "";
      console.log(`${name} / ${repo}: ${db ? `DB_NAME=${db}` : "no DB_NAME"} ${ports}${shared ? " SHARES MAIN DATABASE" : ""}${old}`);
    }
  }
}

try {
  const [command, name] = args;
  if (command === "list") list();
  else if (command === "clean") clean(args.includes("--yes"));
  else if (["add", "remove", "sync"].includes(command) && name && /^[a-z0-9][a-z0-9_-]*$/i.test(name)) {
    if (command === "add") await add(name);
    else if (command === "sync") sync(name);
    else remove(name);
  } else throw new Error("Usage: pnpm worktree add <name> [--apps apps/a,apps/b] [--root <workspace>] | wt list | wt sync <name> | wt remove <name> | wt clean [--yes] [--keep a,b]");
} catch (error) {
  console.error(`wt: ${error.message}`);
  process.exitCode = 1;
}
