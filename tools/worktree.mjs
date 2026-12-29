#!/usr/bin/env node
// Create a buildable worktree for the root and its nested repositories.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { configuredPorts, createWorktreeEnv, envEntries, hasFixedWebPort, portAvailable } from "./worktree-env.mjs";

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
const protectedPagePorts = new Set([5000, 5053, 5076, 5092, 5100]);

function directories(path) {
  if (!existsSync(path)) return [];
  return readdirSync(path, { withFileTypes: true }).filter(e => e.isDirectory() && !skipped.has(e.name)).map(e => e.name);
}
let repoCache;
function knownRepos() {
  if (repoCache) return repoCache;
  const candidates = [...BASE, ...Object.values(STACKS).flat(), ...(extra ?? [])];
  for (const group of ["apps", "devkits", "packages"]) {
    for (const dir of directories(join(root, group))) candidates.push(`${group}/${dir}`);
  }
  repoCache = [...new Set(candidates)].filter(repo => existsSync(join(root, repo, ".git")));
  return repoCache;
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

function linkedWorktreePaths(repo) {
  const source = join(root, repo);
  return git(source, ["worktree", "list", "--porcelain"])
    .split(/\r?\n/)
    .flatMap(line => line.startsWith("worktree ") ? [line.slice(9)] : []);
}

// Read only .env files and known Vite configs. Never print their contents.
function usedPorts() {
  const used = new Set();
  const seen = new Set();
  const collect = path => {
    const key = resolve(path).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    for (const [, port] of configuredPorts(entriesAt(path))) used.add(port);
    for (const file of configPaths(path)) {
      const text = read(file);
      for (const m of text.matchAll(/\bport\s*:\s*(\d+)(\s*\+\s*1)?|https?:\/\/(?:127\.0\.0\.1|localhost):(\d+)/g))
        used.add(m[3] ? Number(m[3]) : Number(m[1]) + (m[2] ? 1 : 0));
    }
  };
  for (const repo of knownRepos()) {
    collect(join(root, repo));
    for (const path of linkedWorktreePaths(repo)) collect(path);
  }
  return used;
}

function workspaceFilters(dest, repos) {
  const filters = ["--filter", "."];
  for (const repo of repos) {
    if (repo === ".") continue;
    const path = join(targetFor(dest, repo), "package.json");
    if (!existsSync(path)) continue;
    const name = JSON.parse(read(path)).name;
    if (typeof name === "string" && /^[\w@./-]+$/.test(name)) filters.push("--filter", `${name}...`);
  }
  return filters;
}

function packagesLinked(dest, repos) {
  return repos.every(repo => repo === "." || existsSync(join(targetFor(dest, repo), "node_modules", ".modules.yaml"))) &&
    existsSync(join(dest, "node_modules", ".modules.yaml"));
}

function hasExtraSecretSettings(path) {
  const local = envPath(path), example = join(path, ".env.example");
  if (!existsSync(local)) return false;
  const values = entriesAt(path), allowed = existsSync(example) ? envEntries(read(example)) : new Map();
  return [...values.keys()].some(key => /(?:token|secret|password|api[_-]?key)/i.test(key) && key !== "DB_PASSWORD" && !allowed.has(key));
}

function linkPackages(dest, repos) {
  if (packagesLinked(dest, repos)) return false;
  const args = ["install", "--offline", "--frozen-lockfile", ...workspaceFilters(dest, repos)];
  const windows = process.platform === "win32";
  const command = windows ? process.env.ComSpec ?? "cmd.exe" : "pnpm";
  const commandArgs = windows ? ["/d", "/s", "/c", ["pnpm", ...args].join(" ")] : args;
  execFileSync(command, commandArgs, {
    cwd: dest,
    encoding: "utf8",
    stdio: "inherit",
    windowsHide: true,
  });
  return true;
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
    const to = envPath(target), local = envPath(source), example = join(source, ".env.example");
    const template = existsSync(example) ? example : local;
    const plan = await createWorktreeEnv(template, to, name, used, undefined, existsSync(local) ? local : undefined);
    if (plan.kind === "existing") {
      if (plan.shared) console.warn(`  WARNING: ${to}:${plan.entry.line} DB_NAME SHARES MAIN DATABASE (${plan.entry.value}); change this line to a worktree database.`);
      continue;
    }
    if (plan.kind === "missing") continue;
    console.log(`    created ${to}${plan.values.has("DB_NAME") ? ` (DB_NAME=${plan.values.get("DB_NAME")})` : ""}`);
    for (const file of configPaths(target))
      if (hasFixedWebPort(read(file))) console.warn(`  WARNING: ${file}: web:dev here still talks to the main server`);
  }
  try {
    if (linkPackages(dest, reposFor(name))) console.log("\nWorkspace packages linked from the local pnpm store (offline, frozen lockfile).");
    else console.log("\nWorkspace packages already linked.");
  } catch (error) {
    throw new Error(`Worktree and private env files were kept, but dependency linking failed. Run pnpm install --offline --frozen-lockfile in ${dest}. ${error.message}`);
  }
  console.log(`\nReady: ${dest}`);
  console.log("Start the app to create its own database and run migrations. Worktree .env files contain no copied credentials.");
}
// Files git does not show, but which nobody can make again.
function privateFilesWalk(dir, found = [], top = dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === ".private-backup") found.push(relative(top, path));
      else if (e.name !== "node_modules" && e.name !== ".git") privateFilesWalk(path, found, top);
    } else if (/\.(sql|dump|bak|pfx|p12|pem|key)$/i.test(e.name)) found.push(relative(top, path));
  }
  return found;
}
function privateFiles(dir) {
  try {
    const output = execFileSync("rg", [
      "--files", "--hidden", "--no-ignore", "-g", "!**/.git/**", "-g", "!**/node_modules/**",
      "-g", "*.sql", "-g", "*.dump", "-g", "*.bak", "-g", "*.pfx", "-g", "*.p12", "-g", "*.pem", "-g", "*.key",
      "-g", "**/.private-backup/**",
    ], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return output.split(/\r?\n/).filter(Boolean);
  } catch (error) {
    if (error.status === 1) return [];
    return privateFilesWalk(dir);
  }
}
let registryCache;
function worktreeRegistry() {
  if (registryCache) return registryCache;
  registryCache = new Map();
  for (const repo of knownRepos()) {
    const source = join(root, repo);
    for (const block of git(source, ["worktree", "list", "--porcelain"]).split(/\r?\n\r?\n/)) {
      const path = block.match(/^worktree (.+)$/m)?.[1];
      if (!path) continue;
      registryCache.set(resolve(path).toLowerCase(), {
        repo,
        branch: block.match(/^branch (.+)$/m)?.[1]?.replace(/^refs\/heads\//, "") ?? "",
        locked: /^locked(?: |$)/m.test(block),
        prunable: /^prunable(?: |$)/m.test(block),
      });
    }
  }
  return registryCache;
}
const ownRepos = dest => knownRepos().filter(repo => {
  const item = worktreeRegistry().get(resolve(targetFor(dest, repo)).toLowerCase());
  return item?.repo === repo;
}).reverse();
function worktreeFlags(source, target) {
  const repo = knownRepos().find(candidate => resolve(join(root, candidate)).toLowerCase() === resolve(source).toLowerCase());
  const item = worktreeRegistry().get(resolve(target).toLowerCase());
  return item?.repo === repo ? { locked: item.locked, prunable: item.prunable } : { locked: false, prunable: false };
}
function worktreeBranch(target) { return worktreeRegistry().get(resolve(target).toLowerCase())?.branch ?? ""; }
const mainBranchCache = new Map();
function hasMain(source) {
  const key = resolve(source).toLowerCase();
  if (!mainBranchCache.has(key)) mainBranchCache.set(key, Boolean(git(source, ["branch", "--list", "main"])));
  return mainBranchCache.get(key);
}
const lastUse = name => Math.max(...ownRepos(join(worktreeRoot, name)).map(repo => {
  const gitFile = read(join(targetFor(join(worktreeRoot, name), repo), ".git"));
  const gitDir = resolve(targetFor(join(worktreeRoot, name), repo), gitFile.trim().replace(/^gitdir:\s*/, ""));
  return statSync(join(gitDir, "logs/HEAD")).mtimeMs;
}));

function privateFilesByWorktree() {
  try {
    const output = execFileSync("rg", [
      "--files", "--hidden", "--no-ignore", "-g", "!**/.git/**", "-g", "!**/node_modules/**",
      "-g", "*.sql", "-g", "*.dump", "-g", "*.bak", "-g", "*.pfx", "-g", "*.p12", "-g", "*.pem", "-g", "*.key",
      "-g", "**/.private-backup/**",
    ], { cwd: worktreeRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const byName = new Map();
    for (const file of output.split(/\r?\n/).filter(Boolean)) {
      const parts = file.split(/[\\/]/), name = parts.shift();
      if (name) byName.set(name, [...(byName.get(name) ?? []), parts.join(sep)]);
    }
    return byName;
  } catch (error) {
    if (error.status === 1) return new Map();
    return null;
  }
}
function keepReasons(name, { probeInUse = true, privatePaths } = {}) {
  const dest = join(worktreeRoot, name), reasons = [];
  let repos = [];
  try { repos = ownRepos(dest); } catch { /* Report below without repairing an unreadable folder. */ }
  if (!repos.length) return ["not a worktree of ours; look by hand"];
  let recent = false, ageUnclear = false;
  try { recent = Date.now() - lastUse(name) < 3 * 3600e3; }
  catch { ageUnclear = true; }
  const priv = privatePaths ?? privateFiles(dest);
  if (priv.length) reasons.push(`private or backup files: ${priv.slice(0, 3).join(", ")}`);
  for (const repo of repos) {
    for (const [, port] of configuredPorts(entriesAt(targetFor(dest, repo))))
      if (protectedPagePorts.has(port)) reasons.push(`${repo}: running page port ${port} is protected`);
  }
  if (recent) reasons.push("used in the last 3 hours");
  if (ageUnclear) reasons.push("worktree usage time is unclear");
  // Active or uncertain worktrees stay without launching per-repository Git checks.
  if (recent || ageUnclear) return [...new Set(reasons)];
  for (const repo of repos) {
    const target = targetFor(dest, repo), source = join(root, repo), own = repo === "." ? repos.filter(r => r !== ".") : [];
    const flags = worktreeFlags(source, target);
    if (flags.locked) reasons.push(`${repo}: Git worktree is locked`);
    if (flags.prunable) reasons.push(`${repo}: Git marks this worktree prunable`);
    const branch = worktreeBranch(target);
    if (branch !== `worktree/${name}`) reasons.push(`${repo}: wrong branch ${branch || "(detached)"}`);
    const unsaved = git(target, ["status", "--porcelain", "--untracked-files=normal"]).split("\n")
      .map(l => l.replace(/^.{1,2}\s+/, "").replace(/"/g, ""))
      .filter(p => p && !(repo === "packages/ui" && GENERATED.has(p)) && !own.some(r => r === p.replace(/\/$/, "") || r.startsWith(p)));
    if (unsaved.length) reasons.push(`${repo}: ${unsaved.length} unsaved (${unsaved.slice(0, 3).join(", ")})`);
    if (!hasMain(source)) reasons.push(`${repo}: no main to compare`);
    else {
      const ahead = Number(git(target, ["rev-list", "--count", "main..HEAD"]));
      if (ahead) reasons.push(`${repo}: ${ahead} commits not in main`);
    }
  }
  if (probeInUse && !reasons.length) {
    // Windows refuses to rename a folder a program works in.
    try { renameSync(dest, dest + ".try"); renameSync(dest + ".try", dest); }
    catch { reasons.push("a program runs in it"); }
  }
  return [...new Set(reasons)];
}

function cleanCategory(reasons) {
  if (!reasons.length) return "merged and clean";
  if (reasons.some(r => r.includes("private or backup"))) return "private files";
  if (reasons.some(r => r.includes("unsaved"))) return "unsaved work";
  if (reasons.some(r => r.includes("commits not in main"))) return "unmerged work";
  return "unclear";
}

function clean(yes) {
  const keep = new Set([...Object.keys(STACKS), ...(option("--keep")?.split(",") ?? [])]);
  const counts = new Map([["merged and clean", 0], ["unsaved work", 0], ["private files", 0], ["unmerged work", 0], ["unclear", 0]]);
  const privateByName = privateFilesByWorktree();
  let gone = 0, stay = 0;
  for (const name of directories(worktreeRoot)) {
    const reasons = keep.has(name) ? ["main folder of the app, or named with --keep"] : keepReasons(name, { privatePaths: privateByName ? privateByName.get(name) ?? [] : undefined });
    const category = cleanCategory(reasons);
    counts.set(category, (counts.get(category) ?? 0) + 1);
    if (reasons.length) { console.log(`  stays  ${name} [${category}]: ${reasons.join("; ")}`); stay++; continue; }
    try { if (yes) remove(name); else console.log(`  free   ${name}`); gone++; }
    catch (error) { console.log(`  stays  ${name}: ${error.message.split("\n")[0]}`); stay++; }
  }
  console.log(`Categories: ${[...counts].map(([label, count]) => `${label} ${count}`).join(", ")}.`);
  console.log(`${gone} ${yes ? "removed" : "can go"}, ${stay} stay. Branches and databases are kept.${yes ? "" : " Remove them with: pnpm worktree clean --yes"}`);
}
function branchState(target, source) {
  const branch = git(target, ["branch", "--show-current"]);
  let behind = null, ahead = null;
  try {
    behind = Number(git(target, ["rev-list", "--count", `HEAD..${git(source, ["rev-parse", "main"])}`]));
    ahead = Number(git(target, ["rev-list", "--count", `${git(source, ["rev-parse", "main"])}..HEAD`]));
  } catch { /* A detached repo or missing main is reported by the caller. */ }
  return { branch, behind, ahead };
}
async function doctor(name, repair = false) {
  if (repair && !name) throw new Error("Use pnpm worktree doctor <name> --repair so repairs stay scoped to one folder.");
  const names = name ? [name] : directories(worktreeRoot);
  let problems = 0;
  for (const item of names) {
    const dest = join(worktreeRoot, item), repos = ownRepos(dest);
    if (!repos.length) {
      console.log(`${item}: unclear — not a worktree of ours; inspect it by hand.`);
      problems++;
      continue;
    }
    const issues = [];
    let blockedRepair = false;
    for (const repo of repos) {
      const target = targetFor(dest, repo), source = join(root, repo), branch = branchState(target, source);
      const expected = `worktree/${item}`;
      const own = repo === "." ? repos.filter(r => r !== ".") : [];
      if (branch.branch !== expected) { issues.push(`${repo}: wrong branch (${branch.branch || "detached"}; expected ${expected})`); blockedRepair = true; }
      const changes = git(target, ["status", "--porcelain", "--untracked-files=normal"]).split("\n")
        .map(l => l.replace(/^.{1,2}\s+/, "").replace(/"/g, ""))
        .filter(p => p && !(repo === "packages/ui" && GENERATED.has(p)) && !own.some(r => r === p.replace(/\/$/, "") || r.startsWith(p)));
      if (changes.length) { issues.push(`${repo}: ${changes.length} unsaved change(s)`); blockedRepair = true; }
      if (branch.behind == null) issues.push(`${repo}: main branch unavailable; age unclear`);
      else if (branch.behind) issues.push(`${repo}: old main (${branch.behind} commit(s) behind)`);
      if (branch.ahead) { issues.push(`${repo}: ${branch.ahead} commit(s) not in main`); blockedRepair = true; }
      const flags = worktreeFlags(source, target);
      if (flags.locked) { issues.push(`${repo}: Git worktree is locked; not unlocked automatically`); blockedRepair = true; }
      if (flags.prunable) { issues.push(`${repo}: Git marks worktree registration prunable`); blockedRepair = true; }
      if (repo !== "." && !existsSync(join(target, "node_modules", ".modules.yaml")))
        issues.push(`${repo}: packages are not linked`);
      if (hasExtraSecretSettings(target)) { issues.push(`${repo}: .env has secret settings outside its example; left unchanged`); blockedRepair = true; }
      const ports = [...new Set(configuredPorts(entriesAt(target)).map(([, port]) => port))];
      for (const port of ports) {
        if (protectedPagePorts.has(port)) { issues.push(`${repo}: protected running-page port ${port}`); blockedRepair = true; }
        else if (!(await portAvailable(port))) { issues.push(`${repo}: port ${port} is taken by a running process; left unchanged`); blockedRepair = true; }
      }
    }
    if (!existsSync(join(dest, "node_modules", ".modules.yaml"))) issues.push("workspace packages are not linked");
    const privatePaths = privateFiles(dest);
    if (privatePaths.length) { issues.push(`private/backup files need a person (${privatePaths.slice(0, 3).join(", ")})`); blockedRepair = true; }
    let recent = true;
    try { recent = Date.now() - lastUse(item) < 3 * 3600e3; } catch { issues.push("worktree use time is unclear"); blockedRepair = true; }
    if (recent) { issues.push("used in the last 3 hours; keep it"); blockedRepair = true; }
    if (!issues.length) issues.push("healthy: correct branches, linked packages, no unsaved work, private files, or known port collision");
    console.log(`${item}: ${issues.join("; ")}`);
    problems += issues.some(issue => !issue.startsWith("healthy:")) ? 1 : 0;
    if (!repair) continue;
    if (blockedRepair) {
      console.log(`  No repair: this folder may be active or hold work. Nothing was changed.`);
      continue;
    }
    const sharedBehind = repos.some(repo => SHARED.includes(repo) && (branchState(targetFor(dest, repo), join(root, repo)).behind ?? 0) > 0);
    if (sharedBehind) {
      console.log("  Repair: applying the existing clean fast-forward sync to root/UI only.");
      sync(item);
    }
    if (!packagesLinked(dest, repos)) {
      console.log("  Repair: linking packages from the local pnpm store with a frozen offline lockfile.");
      linkPackages(dest, repos);
    }
    console.log("  No port, lock, private file, unsaved change, or app-branch repair was attempted.");
  }
}

function bytesForFolder(dir, seen) {
  const stack = [dir];
  let logical = 0, unique = 0;
  while (stack.length) {
    const path = stack.pop();
    let entries;
    try { entries = readdirSync(path, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const child = join(path, entry.name);
      if (entry.isDirectory()) { stack.push(child); continue; }
      try {
        const file = statSync(child, { bigint: true });
        const size = Number(file.size);
        logical += size;
        const id = file.ino === 0n ? resolve(child).toLowerCase() : `${file.dev}:${file.ino}`;
        if (!seen.has(id)) { seen.add(id); unique += size; }
      } catch { /* A file disappearing during the estimate is left out. */ }
    }
  }
  return { logical, unique };
}
const sizeText = bytes => `${(bytes / (1024 ** 3)).toFixed(2)} GB`;

function remove(name) {
  const dest = join(worktreeRoot, name);
  if (!existsSync(dest)) throw new Error(`Worktree '${name}' does not exist`);
  const reasons = keepReasons(name);
  if (reasons.length) throw new Error(`'${name}' stays: ${reasons.join("; ")}. Commit and merge first.`);
  const repos = ownRepos(dest);
  for (const repo of repos) {
    const db = dbAt(targetFor(dest, repo));
    if (db) console.log(`  ${repo}: database ${db} is kept`);
  }
  for (const repo of repos) {
    git(join(root, repo), ["worktree", "remove", targetFor(dest, repo)]);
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
  const names = directories(worktreeRoot), repos = knownRepos(), counts = new Map([["merged and clean", 0], ["unsaved work", 0], ["private files", 0], ["unmerged work", 0], ["unclear", 0]]);
  const seenFiles = new Set();
  let logicalBytes = 0, uniqueBytes = 0;
  for (const name of names) {
    const protectedFolder = Object.hasOwn(STACKS, name);
    const reasons = protectedFolder ? ["main app folder is protected"] : keepReasons(name, { probeInUse: false });
    const category = cleanCategory(reasons);
    counts.set(category, (counts.get(category) ?? 0) + 1);
    const size = bytesForFolder(join(worktreeRoot, name), seenFiles);
    logicalBytes += size.logical;
    uniqueBytes += size.unique;
    console.log(`${name}: ${category} · ${sizeText(size.unique)} unique here${reasons.length ? ` · ${reasons.join("; ")}` : ""}`);
    for (const repo of repos) {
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
  console.log(`Folders: ${names.length}. ${[...counts].map(([label, count]) => `${label}: ${count}`).join(" · ")}.`);
  console.log(`Disk estimate: ${sizeText(uniqueBytes)} unique file data; ${sizeText(logicalBytes)} logical size (hard-linked package files count once in unique total).`);
}

try {
  const [command, name] = args;
  if (command === "list") list();
  else if (command === "doctor") {
    const target = args.slice(1).find(value => !value.startsWith("--"));
    if (target && !/^[a-z0-9][a-z0-9_-]*$/i.test(target)) throw new Error(`Invalid worktree name '${target}'`);
    await doctor(target, args.includes("--repair"));
  }
  else if (command === "clean") clean(args.includes("--yes"));
  else if (["add", "remove", "sync"].includes(command) && name && /^[a-z0-9][a-z0-9_-]*$/i.test(name)) {
    if (command === "add") await add(name);
    else if (command === "sync") sync(name);
    else remove(name);
  } else throw new Error("Usage: pnpm worktree add <name> [--apps apps/a,apps/b] | worktree doctor [<name> [--repair]] | worktree list | worktree sync <name> | worktree remove <name> | worktree clean [--yes] [--keep a,b]");
} catch (error) {
  console.error(`wt: ${error.message}`);
  process.exitCode = 1;
}
