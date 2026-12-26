#!/usr/bin/env node
// Shared steps of the staff developer setup (called by tools/setup/windows/*.ps1 and tools/setup/linux/*.sh).
// Needs only Node 26 and Git. Run the OS script, not this file, on a new machine.
//
//   node tools/setup/core.mjs setup --profile <core|texlabs|tconnect|lead> [--no-build] [--no-worktree]
//   node tools/setup/core.mjs doctor     check tools, repos, .env, database, ui build — with the fix for each problem
//   node tools/setup/core.mjs sync       pull every repo that is present (fast-forward only)
//
// After setup the same commands are also: pnpm setup:dev, pnpm doctor, pnpm sync.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const isWindows = process.platform === "win32";
const manifest = JSON.parse(readFileSync(join(root, "repos.json"), "utf8"));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const localState = join(root, ".dev-profile.json"); // which profile this machine uses (git-ignored)

const ok = (text) => console.log(`  ok  ${text}`);
const bad = (text, fix) => console.log(`  !!  ${text}${fix ? `\n      fix: ${fix}` : ""}`);
const step = (text) => console.log(`\n== ${text}`);
// On Windows pnpm/npm are .cmd files: run them through the shell as one quoted command line.
const line = (cmd, args) => [cmd, ...args.map((a) => (/[\s"]/.test(a) ? `"${a.replaceAll('"', '\\"')}"` : a))].join(" ");
const run = (cmd, args, cwd = root) => {
  const result = isWindows
    ? spawnSync(line(cmd, args), { cwd, stdio: "inherit", shell: true })
    : spawnSync(cmd, args, { cwd, stdio: "inherit" });
  if (result.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed (exit ${result.status})`);
};
const quiet = (cmd, args, cwd = root) => {
  try {
    const options = { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] };
    return (isWindows ? execFileSync(line(cmd, args), { ...options, shell: true }) : execFileSync(cmd, args, options)).trim();
  } catch {
    return null;
  }
};

function reposFor(profile) {
  if (!manifest.profiles[profile]) throw new Error(`unknown profile '${profile}'. Use one of: ${Object.keys(manifest.profiles).join(", ")}`);
  return manifest.repos.filter((repo) => repo.profiles.includes(profile));
}

/** Folders that hold a .env.example (cxserver and every app). */
function envFolders() {
  const folders = ["cxserver"];
  const apps = join(root, "apps");
  if (existsSync(apps)) for (const app of readdirSync(apps)) folders.push(`apps/${app}`);
  return folders.filter((folder) => existsSync(join(root, folder, ".env.example")));
}

function checkTools() {
  step("Tools");
  const major = Number(process.versions.node.split(".")[0]);
  if (major >= 26) ok(`node ${process.versions.node}`);
  else throw new Error(`Node 26 is required (found ${process.versions.node}). Install it from nodejs.org, then run again.`);
  const git = quiet("git", ["--version"]);
  if (git) ok(git);
  else throw new Error("Git is required. Install it from git-scm.com, then run again.");
  const wanted = String(pkg.packageManager ?? "pnpm@12").replace(/^pnpm@/, "");
  const have = quiet("pnpm", ["--version"]);
  if (have === wanted) ok(`pnpm ${have}`);
  else {
    console.log(`  ..  pnpm ${have ?? "missing"} → installing pnpm@${wanted} (npm install -g)`);
    run("npm", ["install", "-g", `pnpm@${wanted}`]);
    ok(`pnpm ${quiet("pnpm", ["--version"])}`);
  }
}

function cloneRepos(profile) {
  step(`Repos for profile '${profile}'`);
  for (const repo of reposFor(profile)) {
    const target = join(root, repo.path);
    if (existsSync(join(target, ".git"))) {
      ok(`${repo.path} (already cloned)`);
      continue;
    }
    if (existsSync(target) && readdirSync(target).length) {
      bad(`${repo.path} exists but is not a git repo`, `move it away, then run setup again`);
      continue;
    }
    console.log(`  ..  cloning ${repo.url} → ${repo.path}`);
    run("git", ["clone", repo.url, repo.path]);
    ok(repo.path);
  }
}

async function ask(rl, question, fallback, hidden = false) {
  if (!hidden) return (await rl.question(`  ${question}${fallback ? ` [${fallback}]` : ""}: `)).trim() || fallback;
  // Hidden input for the password (no echo).
  process.stdout.write(`  ${question}: `);
  const output = rl.output;
  const write = output.write.bind(output);
  output.write = (chunk) => (chunk === "\n" || chunk === "\r\n" ? write(chunk) : true);
  const answer = await rl.question("");
  output.write = write;
  process.stdout.write("\n");
  return answer.trim() || fallback;
}

async function writeEnvFiles() {
  step(".env files (asked once, written for every app; never committed)");
  const missing = envFolders().filter((folder) => !existsSync(join(root, folder, ".env")));
  if (!missing.length) {
    ok("every app already has .env");
    return;
  }
  console.log("  MariaDB login for development (each app uses its own <app>_dev database, created on first start):");
  let db;
  if (process.stdin.isTTY) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    db = {
      DB_HOST: await ask(rl, "DB host", "127.0.0.1"),
      DB_PORT: await ask(rl, "DB port", "3306"),
      DB_USER: await ask(rl, "DB user", "root"),
      DB_PASSWORD: await ask(rl, "DB password", "", true),
    };
    rl.close();
  } else {
    // Answers piped in (automation): host, port, user, password — one per line.
    const [host, port, user, password] = readFileSync(0, "utf8").split(/\r?\n/);
    db = { DB_HOST: host || "127.0.0.1", DB_PORT: port || "3306", DB_USER: user || "root", DB_PASSWORD: password ?? "" };
    console.log(`  (read from input: ${db.DB_USER}@${db.DB_HOST}:${db.DB_PORT})`);
  }
  for (const folder of missing) {
    let text = readFileSync(join(root, folder, ".env.example"), "utf8");
    for (const [key, value] of Object.entries(db)) text = text.replace(new RegExp(`^${key}=.*$`, "m"), `${key}=${value}`);
    writeFileSync(join(root, folder, ".env"), text);
    ok(`${folder}/.env`);
  }
}

async function checkDatabase() {
  const folder = envFolders().find((f) => existsSync(join(root, f, ".env")));
  if (!folder) return bad("no .env yet, cannot check the database", "node tools/setup/core.mjs setup --profile <p>");
  const env = Object.fromEntries(
    readFileSync(join(root, folder, ".env"), "utf8")
      .split(/\r?\n/)
      .filter((line) => line.includes("=") && !line.startsWith("#"))
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );
  let mysql;
  try {
    mysql = createRequire(join(root, "packages/framework/package.json"))("mysql2/promise");
  } catch {
    return bad("database check skipped (dependencies not installed yet)", "pnpm install");
  }
  try {
    const connection = await mysql.createConnection({
      host: env.DB_HOST,
      port: Number(env.DB_PORT),
      user: env.DB_USER,
      password: env.DB_PASSWORD,
      connectTimeout: 5000,
    });
    await connection.end();
    ok(`MariaDB ${env.DB_HOST}:${env.DB_PORT} (user ${env.DB_USER})`);
  } catch (error) {
    bad(`MariaDB ${env.DB_HOST}:${env.DB_PORT} not reachable: ${error.message}`, "start MariaDB, or fix DB_* in the apps' .env files");
  }
}

async function setup(args) {
  const profileIndex = args.indexOf("--profile");
  const profile = profileIndex >= 0 ? args[profileIndex + 1] : undefined;
  if (!profile) throw new Error(`choose a profile: --profile ${Object.keys(manifest.profiles).join(" | ")}`);
  reposFor(profile); // validate early
  console.log(`codexsun developer setup — profile '${profile}': ${manifest.profiles[profile]}`);
  checkTools();
  cloneRepos(profile);
  writeFileSync(localState, `${JSON.stringify({ profile }, null, 2)}\n`);
  step("Install (one pnpm install for every repo)");
  run("pnpm", ["install"]);
  await writeEnvFiles();
  step("Database");
  await checkDatabase();
  if (!args.includes("--no-build")) {
    step("Build ui and check types");
    run("pnpm", ["--filter", "@codexsun/ui", "build"]);
    run("pnpm", ["-r", "--if-present", "typecheck"]);
  }
  const worktree = profile === "core" ? "cxserver" : profile === "lead" ? null : profile;
  const useWorktree = Boolean(worktree) && !args.includes("--no-worktree");
  if (useWorktree) {
    step(`Worktree: develop in worktree/${worktree}`);
    run("node", ["tools/worktree.mjs", "add", worktree]);
    run("pnpm", ["install"], join(root, "worktree", worktree));
  }
  step("Ready");
  console.log(`  Read mcp/docs/index.md first (rules), then mcp/docs/05-tools/new-app.md.`);
  if (useWorktree) console.log(`  Work in: ${join(root, "worktree", worktree)}`);
  else if (worktree) console.log(`  Create your worktree when ready: pnpm worktree add ${worktree}`);
  console.log("  Check any time: pnpm doctor · Update all repos: pnpm sync");
}

async function doctor() {
  const profile = existsSync(localState) ? JSON.parse(readFileSync(localState, "utf8")).profile : null;
  console.log(`codexsun doctor — profile ${profile ?? "(not set; run setup)"}`);
  step("Tools");
  const major = Number(process.versions.node.split(".")[0]);
  major >= 26 ? ok(`node ${process.versions.node}`) : bad(`node ${process.versions.node}`, "install Node 26");
  const git = quiet("git", ["--version"]);
  git ? ok(git) : bad("git missing", "install Git");
  const wanted = String(pkg.packageManager ?? "pnpm@12").replace(/^pnpm@/, "");
  const have = quiet("pnpm", ["--version"]);
  have === wanted ? ok(`pnpm ${have}`) : bad(`pnpm ${have ?? "missing"} (want ${wanted})`, `npm install -g pnpm@${wanted}`);
  step("Repos");
  for (const repo of profile ? reposFor(profile) : manifest.repos) {
    const target = join(root, repo.path);
    if (!existsSync(join(target, ".git"))) {
      bad(`${repo.path} missing`, profile ? `node tools/setup/core.mjs setup --profile ${profile}` : `git clone ${repo.url} ${repo.path}`);
      continue;
    }
    const status = quiet("git", ["status", "-sb"], target)?.split("\n")[0] ?? "";
    const behind = /behind/.test(status);
    behind ? bad(`${repo.path}: ${status}`, "pnpm sync") : ok(`${repo.path} ${status.replace("## ", "")}`);
  }
  step("Install and build");
  existsSync(join(root, "node_modules")) ? ok("node_modules") : bad("node_modules missing", "pnpm install");
  existsSync(join(root, "packages/ui/dist/index.js")) ? ok("ui built") : bad("ui not built", "pnpm --filter @codexsun/ui build");
  step(".env");
  for (const folder of envFolders()) existsSync(join(root, folder, ".env")) ? ok(`${folder}/.env`) : bad(`${folder}/.env missing`, "node tools/setup/core.mjs setup --profile <p>");
  step("Database");
  await checkDatabase();
}

function sync() {
  step("Pull every repo (fast-forward only)");
  for (const repo of [{ path: "." }, ...manifest.repos]) {
    const target = join(root, repo.path);
    if (!existsSync(join(target, ".git"))) continue;
    const pulled = quiet("git", ["pull", "--ff-only"], target);
    pulled === null ? bad(`${repo.path}: could not fast-forward`, `open ${repo.path} and merge by hand`) : ok(`${repo.path}: ${pulled.split("\n").at(-1)}`);
  }
  console.log("\nThen: pnpm install (if lockfile changed)");
}

const [command, ...args] = process.argv.slice(2);
try {
  if (command === "setup") await setup(args);
  else if (command === "doctor") await doctor();
  else if (command === "sync") sync();
  else throw new Error("usage: node tools/setup/core.mjs setup --profile <core|texlabs|tconnect|lead> | doctor | sync");
} catch (error) {
  console.error(`\ndev: ${error.message}`);
  process.exit(1);
}
