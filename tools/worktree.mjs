#!/usr/bin/env node
// Development worktrees: C:\workspace\worktree\<name> = a full, buildable copy made of git worktrees
// of every repo it needs, each on branch worktree/<name>. The main checkout (C:\workspace) stays clean on main.
//
//   pnpm wt add <name> [--apps apps/a,apps/b]   create (known names: cxserver, texlabs, tconnect)
//   pnpm wt list                                 show all worktrees
//   pnpm wt remove <name>                        remove the folder (branches are kept; merge them first)
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const worktreeRoot = join(root, "worktree");

/** Every worktree has the base; each name adds its apps. garments = tconnect + billing (+ ecommerce) when they exist. */
const BASE = [".", "packages/ui", "cxserver"];
const STACKS = {
  cxserver: [],
  texlabs: ["apps/texlabs"],
  tconnect: ["apps/tconnect", "devkits/uiux"], // staff on tconnect also work on ui + the gallery
  coditz: ["devkits/coditz"], // the team board (cdiz refines its UI)
};
/** Files that are not in git but are needed to run (copied once, never overwritten). */
const LOCAL_FILES = [".env"];

const git = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const fail = (message) => {
  console.error(`wt: ${message}`);
  process.exit(1);
};

function reposFor(name, extra) {
  const apps = extra ?? STACKS[name];
  if (!apps) fail(`unknown worktree '${name}'. Known: ${Object.keys(STACKS).join(", ")} (or pass --apps apps/a,apps/b)`);
  for (const app of apps) if (!existsSync(join(root, app, ".git"))) fail(`${app} is not a repo in C:\\workspace`);
  return [...BASE, ...apps];
}

function add(name, extra) {
  const branch = `worktree/${name}`;
  const dest = join(worktreeRoot, name);
  for (const repo of reposFor(name, extra)) {
    const source = join(root, repo);
    const target = repo === "." ? dest : join(dest, repo);
    if (existsSync(join(target, ".git"))) {
      console.log(`  = ${repo} already there`);
    } else {
      mkdirSync(dirname(target), { recursive: true });
      const exists = git(source, ["branch", "--list", branch]) !== "";
      git(source, ["worktree", "add", target, ...(exists ? [branch] : ["-b", branch])]);
      console.log(`  + ${repo} → ${target} (${branch}${exists ? "" : ", new"})`);
    }
    for (const file of LOCAL_FILES) {
      const from = join(source, file);
      const to = join(target, file);
      if (existsSync(from) && !existsSync(to)) {
        copyFileSync(from, to);
        console.log(`    copied ${repo}/${file}`);
      }
    }
  }
  console.log(`\nNext: cd worktree\\${name} && pnpm install && pnpm -r --if-present typecheck`);
  console.log("Note: the copied .env files use the same ports and databases as the main checkout; stop one before starting the other.");
}

function remove(name) {
  const dest = join(worktreeRoot, name);
  if (!existsSync(dest)) fail(`worktree '${name}' does not exist`);
  const repos = [...BASE, ...(STACKS[name] ?? [])].reverse(); // nested first, root last
  for (const repo of repos) {
    const target = repo === "." ? dest : join(dest, repo);
    if (!existsSync(join(target, ".git"))) continue;
    git(join(root, repo), ["worktree", "remove", "--force", target]);
    console.log(`  - ${repo}`);
  }
  console.log(`Removed. Branches worktree/${name} are kept: merge them on main, then delete with git branch -d.`);
}

function list() {
  for (const repo of [".", "packages/ui", "cxserver", ...new Set(Object.values(STACKS).flat())]) {
    if (!existsSync(join(root, repo, ".git"))) continue;
    const lines = git(join(root, repo), ["worktree", "list"]).split("\n").filter((line) => line.includes("worktree"));
    if (lines.length) console.log(`${repo}:\n  ${lines.join("\n  ")}`);
  }
}

const [command, name, ...rest] = process.argv.slice(2);
const appsIndex = rest.indexOf("--apps");
const extra = appsIndex >= 0 ? rest[appsIndex + 1]?.split(",").map((a) => a.trim()).filter(Boolean) : undefined;
if (command === "add" && name) add(name, extra);
else if (command === "remove" && name) remove(name);
else if (command === "list") list();
else fail("usage: pnpm wt add <name> [--apps apps/a,apps/b] | pnpm wt list | pnpm wt remove <name>");
