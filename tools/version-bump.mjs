#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, relative, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { releaseReference } from "./changelog.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const CHANGELOG_FILE = "assist/documentation/CHANGELOG.md";
const SKIP_DIRS = new Set([".git", "node_modules", ".pnpm", "dist", "build", "target", "templates", "worktree", "worktrees", ".worktrees"]);
const execGit = (repo, args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

export function bumpPatch(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/u.exec(String(version));
  if (!match) throw new Error(`Unsupported version format: ${version}`);
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (!Number.isSafeInteger(patch) || patch > 99) throw new Error(`Unsupported release patch: ${version}`);
  if (patch === 0) return `${major}.${minor}.1`;
  if (patch < 99) return `${major}.${minor}.${patch + 1}`;
  return `${major}.${minor + 1}.1`;
}

function allPackageFiles(rootDir) {
  const found = [];
  const walk = (dir) => {
    if (dir !== rootDir && existsSync(resolve(dir, ".git"))) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    if (entries.some((entry) => entry.isFile() && entry.name === "package.json")) found.push(resolve(dir, "package.json"));
    for (const entry of entries) {
      if (!entry.isDirectory() || SKIP_DIRS.has(entry.name) || entry.name.startsWith(".temp")) continue;
      walk(resolve(dir, entry.name));
    }
  };
  walk(rootDir);
  return [...new Set(found)].sort();
}

export function findWorkspacePackageFiles(rootDir) {
  return allPackageFiles(resolve(rootDir));
}

function versionInfo(rootDir) {
  const files = findWorkspacePackageFiles(rootDir);
  const manifests = files.map((file) => ({ file, package: JSON.parse(readFileSync(file, "utf8")) }));
  const root = manifests.find(({ file }) => file === resolve(rootDir, "package.json"));
  if (!root?.package.version) throw new Error("Root package.json does not contain a version.");
  return { files, manifests, version: String(root.package.version) };
}

export function lastReleaseCommit(rootDir) {
  for (const ref of ["main", "origin/main", "refs/remotes/origin/main"]) {
    try {
      const result = execGit(rootDir, ["log", "--extended-regexp", ref, "--grep=^#[0-9.]+ - ", "--format=%H", "-n", "1"]);
      if (result) return result;
    } catch { /* this checkout may not have that ref */ }
  }
  return null;
}

export function changedFilesSinceRelease(rootDir) {
  const files = new Set();
  const base = lastReleaseCommit(rootDir);
  if (base) {
    try { for (const file of execGit(rootDir, ["diff", "--name-only", `${base}...HEAD`]).split(/\r?\n/u)) if (file) files.add(file); } catch { /* fixture without a common base */ }
  }
  try { for (const file of execGit(rootDir, ["diff", "--name-only", "HEAD"]).split(/\r?\n/u)) if (file) files.add(file); } catch { /* not git */ }
  try { for (const file of execGit(rootDir, ["ls-files", "--others", "--exclude-standard"]).split(/\r?\n/u)) if (file) files.add(file); } catch { /* not git */ }
  return [...files].filter(Boolean);
}

export function isDatabaseUpdateFile(file) {
  const normalized = file.replaceAll("\\", "/").toLowerCase();
  const fileName = normalized.split("/").pop() ?? "";
  return normalized.includes("/migrations/") || normalized.includes("/migration-manager/") ||
    normalized.includes("/tenant-database/") || normalized.includes("/infrastructure/database/") ||
    normalized.includes("/database/") || normalized.includes("/src/db/") ||
    /(?:^|\/)(?:schema|migration)\.(?:ts|sql)$/u.test(normalized) ||
    fileName.endsWith(".schema.ts") || fileName.endsWith(".migration.ts") || fileName.endsWith(".database.ts");
}

function resolveDatabaseUpdate(rootDir, requested) {
  if (requested === true || requested === false) return { files: [], hasUpdate: requested, mode: "manual" };
  const files = changedFilesSinceRelease(rootDir).filter(isDatabaseUpdateFile);
  return { files, hasUpdate: files.length > 0, mode: "auto" };
}

function nextVersion(currentVersion, changelog, repoName, requestedStart) {
  if (requestedStart) {
    const hasReference = /^Reference:\s*#[\d.]+\s*$/mu.test(changelog);
    if (hasReference) throw new Error("--start can only be used before this repository's first versioned release.");
    const allowed = requestedStart === "2.0.1" || (basename(repoName).toLowerCase() === "imerge" && requestedStart === "1.0.1");
    if (!allowed) throw new Error("Clean start must be 2.0.1; only imerge may start at 1.0.1.");
    const current = String(currentVersion).split(".").map(Number);
    const requested = requestedStart.split(".").map(Number);
    const isImergeReset = basename(repoName).toLowerCase() === "imerge" && requestedStart === "1.0.1";
    if (!isImergeReset && requested.some((value, index) => value < current[index] && requested.slice(0, index).every((part, partIndex) => part === current[partIndex])))
      throw new Error("Clean start cannot lower the current version.");
    return requestedStart;
  }
  return bumpPatch(currentVersion);
}

function getEol(text) { return text.includes("\r\n") ? "\r\n" : "\n"; }

function updateVersionState(content, version, eol) {
  const reference = releaseReference(version);
  const fields = [
    `Current version: ${version}`,
    `Release tag: v-${version}`,
    `Changelog label: v ${version}`,
    `Reference: #${reference}`,
  ];
  const start = content.indexOf("## Version State");
  if (start < 0) {
    const firstRelease = content.search(/^## (?:v-)?\d+\.\d+\.\d+/mu);
    const insertAt = firstRelease < 0 ? content.length : firstRelease;
    const state = ["## Version State", "", ...fields, "", ""].join(eol);
    return `${content.slice(0, insertAt)}${state}${content.slice(insertAt)}`;
  }
  const afterHeader = content.indexOf("\n", start);
  const nextHeading = content.indexOf("\n## ", afterHeader < 0 ? start : afterHeader + 1);
  const end = nextHeading < 0 ? content.length : nextHeading;
  const block = content.slice(start, end);
  const labels = ["Current version", "Release tag", "Changelog label", "Reference"];
  const replacement = block.split(/\r?\n/u).map((line) => {
    const index = labels.findIndex((label) => line.startsWith(`${label}:`));
    return index < 0 ? line : fields[index];
  });
  for (const [index, field] of fields.entries()) {
    if (replacement.some((line) => line.startsWith(`${labels[index]}:`))) continue;
    const previousLabel = labels.slice(0, index).reverse().find((label) => replacement.some((line) => line.startsWith(`${label}:`)));
    const previousIndex = previousLabel ? replacement.findIndex((line) => line.startsWith(`${previousLabel}:`)) : 0;
    replacement.splice(previousIndex + 1, 0, field);
  }
  return `${content.slice(0, start)}${replacement.join(eol)}${content.slice(end)}`;
}

function setInternalRanges(pkg, packageVersions) {
  const changes = [];
  for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    for (const [name, specifier] of Object.entries(pkg[field] ?? {})) {
      const target = packageVersions.get(name);
      if (!target || /^(?:workspace:|file:|link:)/u.test(String(specifier))) continue;
      const range = /^([~^]?)(\d+\.\d+\.\d+)$/u.exec(String(specifier));
      if (!range) continue;
      const nextSpecifier = `${range[1]}${target}`;
      if (pkg[field][name] !== nextSpecifier) {
        changes.push({ field, name, previous: pkg[field][name], next: nextSpecifier });
        pkg[field][name] = nextSpecifier;
      }
    }
  }
  return changes;
}

function updatePnpmLock(rootDir, changesByImporter) {
  const file = resolve(rootDir, "pnpm-lock.yaml");
  if (!existsSync(file) || !changesByImporter.size) return;
  const text = readFileSync(file, "utf8");
  const eol = getEol(text);
  const lines = text.split(/\r?\n/u);
  const inImporters = lines.findIndex((line) => /^importers:\s*$/u.test(line));
  if (inImporters < 0) return;
  let importer = null;
  let dependency = null;
  let changed = false;
  for (let index = inImporters + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^[^\s#][^:]*:\s*$/u.test(line)) break;
    const importerMatch = /^  (\S.*):\s*$/u.exec(line);
    if (importerMatch) { importer = importerMatch[1].replace(/^['"]|['"]$/gu, ""); dependency = null; continue; }
    const packageMatch = /^      (\S.*):\s*$/u.exec(line);
    if (packageMatch) { dependency = packageMatch[1].replace(/^['"]|['"]$/gu, ""); continue; }
    if (!importer || !dependency || !/^        specifier:\s*/u.test(line)) continue;
    const changes = changesByImporter.get(importer);
    const range = changes?.get(dependency);
    if (!range) continue;
    lines[index] = line.replace(/^        specifier:\s*.*$/u, `        specifier: ${range}`);
    changed = true;
  }
  if (changed) writeFileSync(file, lines.join(eol), "utf8");
}

function updateNestedVersionFiles(rootDir, next) {
  const dirs = walkDirs(rootDir);
  const crates = new Set();
  for (const dir of dirs) {
    const tauri = resolve(dir, "tauri.conf.json");
    if (existsSync(tauri)) {
      const data = JSON.parse(readFileSync(tauri, "utf8"));
      if (Object.hasOwn(data, "version")) { data.version = next; writeFileSync(tauri, `${JSON.stringify(data, null, 2)}\n`, "utf8"); }
    }
    const appManifest = resolve(dir, "cx.app.json");
    if (existsSync(appManifest)) {
      const data = JSON.parse(readFileSync(appManifest, "utf8"));
      if (Object.hasOwn(data, "version")) { data.version = next; writeFileSync(appManifest, `${JSON.stringify(data, null, 2)}\n`, "utf8"); }
    }
    const cargo = resolve(dir, "Cargo.toml");
    if (existsSync(cargo)) {
      const original = readFileSync(cargo, "utf8");
      let section = "";
      const updated = original.split(/(\r?\n)/u).map(line => {
        const header = /^\s*\[([^\]]+)\]\s*$/u.exec(line);
        if (header) section = header[1];
        const name = section === "package" ? /^\s*name\s*=\s*"([^"]+)"/u.exec(line)?.[1] : null;
        if (name) crates.add(name);
        return ["package", "workspace.package"].includes(section)
          ? line.replace(/^(\s*version\s*=\s*")[^"]+(".*)$/u, `$1${next}$2`) : line;
      }).join("");
      if (updated !== original) writeFileSync(cargo, updated, "utf8");
    }
  }
  for (const dir of dirs) {
    const lock = resolve(dir, "Cargo.lock");
    if (!existsSync(lock)) continue;
    const original = readFileSync(lock, "utf8");
    const updated = original.replace(/\[\[package\]\][\s\S]*?(?=\r?\n\[\[package\]\]|$)/gu, block => {
      const name = /^name\s*=\s*"([^"]+)"/mu.exec(block)?.[1];
      if (!name || !crates.has(name) || /^source\s*=/mu.test(block)) return block;
      return block.replace(/^(version\s*=\s*")[^"]+(".*)$/mu, `$1${next}$2`);
    });
    if (updated !== original) writeFileSync(lock, updated, "utf8");
  }
}

function walkDirs(rootDir) {
  const result = [];
  const walk = (dir) => {
    if (dir !== rootDir && existsSync(resolve(dir, ".git"))) return;
    result.push(dir);
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) if (entry.isDirectory() && !SKIP_DIRS.has(entry.name) && !entry.name.startsWith(".temp")) walk(resolve(dir, entry.name));
  };
  walk(rootDir);
  return result;
}

function updateChangelog(rootDir, currentVersion, nextVersion, title, databaseUpdate, oldContent, cleanStart = false) {
  const file = resolve(rootDir, CHANGELOG_FILE);
  const eol = getEol(oldContent);
  const reference = releaseReference(nextVersion);
  let content = updateVersionState(oldContent, nextVersion, eol);
  const stamp = formatLocalTimestamp(new Date());
  const entry = [
    `## v-${nextVersion}`, "", `### [v ${nextVersion}] ${stamp} - ${title}`, "",
    "#### Database Changes", "", `- Database update: ${databaseUpdate.hasUpdate ? "Yes" : "No"}.`, "",
    "#### App Codebase Changes", "", `- Bumped all repository packages to ${nextVersion}.`,
    ...(cleanStart ? [`- Numbering starts again; before: ${currentVersion}.`] : []), "",
  ].join(eol);
  const marker = content.search(/^## (?:v-)?\d+\.\d+\.\d+/mu);
  const insertAt = marker < 0 ? content.length : marker;
  content = `${content.slice(0, insertAt)}${entry}${eol}${content.slice(insertAt)}`;
  return { content, subject: `#${reference} - ${title}` };
}

export function bumpNextVersion(rootDir = process.cwd(), title = "version update", options = {}) {
  const repo = resolve(rootDir);
  const lock = resolve(repo, ".version-bump.lock");
  try { mkdirSync(lock); } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "EEXIST") throw new Error("Another version bump is running for this repository.");
    throw error;
  }
  try {
    const { files, manifests, version: currentVersion } = versionInfo(repo);
    const logFile = resolve(repo, CHANGELOG_FILE);
    const rootLog = resolve(repo, "CHANGELOG.md");
    const oldLogFile = existsSync(logFile) ? logFile : rootLog;
    if (!existsSync(oldLogFile)) throw new Error(`No changelog found at ${CHANGELOG_FILE} or repository root.`);
    const oldLog = readFileSync(oldLogFile, "utf8");
    const next = nextVersion(currentVersion, oldLog, repo, options.startVersion);
    const databaseUpdate = resolveDatabaseUpdate(repo, options.databaseUpdate);
    const packageVersions = new Map(manifests.filter(({ package: pkg }) => pkg.name).map(({ package: pkg }) => [pkg.name, next]));
    const internalChanges = new Map();
    const contents = new Map();
    for (const { file, package: pkg } of manifests) {
      const oldPackageVersion = String(pkg.version ?? currentVersion);
      const relativeDir = relative(repo, dirname(file)).replaceAll("\\", "/") || ".";
      const changes = setInternalRanges(pkg, packageVersions);
      if (changes.length) internalChanges.set(relativeDir === "." ? "." : `./${relativeDir}`, new Map(changes.map((change) => [change.name, change.next])));
      if (Object.hasOwn(pkg, "version")) pkg.version = next;
      contents.set(file, `${JSON.stringify(pkg, null, 2)}\n`);
      void oldPackageVersion;
    }
    const changelog = updateChangelog(repo, currentVersion, next, title, databaseUpdate, oldLog, Boolean(options.startVersion));
    if (oldLogFile === rootLog) {
      const documentationDir = dirname(logFile);
      mkdirSync(documentationDir, { recursive: true });
      try { execGit(repo, ["mv", "--", "CHANGELOG.md", "assist/documentation/CHANGELOG.md"]); }
      catch {
        writeFileSync(logFile, oldLog, "utf8");
        rmSync(rootLog, { force: true });
      }
    }
    for (const [file, content] of contents) writeFileSync(file, content, "utf8");
    updatePnpmLock(repo, internalChanges);
    updateNestedVersionFiles(repo, next);
    writeFileSync(logFile, changelog.content, "utf8");
    return { currentVersion, nextVersion: next, reference: releaseReference(next), databaseUpdate, subject: changelog.subject, packageFiles: files };
  } finally { rmSync(lock, { recursive: true, force: true }); }
}

export function describeBump(rootDir = process.cwd(), title = "version update", options = {}) {
  const repo = resolve(rootDir);
  const { files, version } = versionInfo(repo);
  const oldLogPath = existsSync(resolve(repo, CHANGELOG_FILE)) ? resolve(repo, CHANGELOG_FILE) : resolve(repo, "CHANGELOG.md");
  const oldLog = readFileSync(oldLogPath, "utf8");
  const next = nextVersion(version, oldLog, repo, options.startVersion);
  return {
    currentVersion: version, nextVersion: next, reference: releaseReference(next),
    packageFiles: files.map((file) => ({ file: relative(repo, file).replaceAll("\\", "/"), currentVersion: JSON.parse(readFileSync(file, "utf8")).version ?? "—", nextVersion: next })),
    databaseUpdate: resolveDatabaseUpdate(repo, options.databaseUpdate),
    changelogFile: CHANGELOG_FILE, title, subject: `#${releaseReference(next)} - ${title}`,
  };
}

function formatLocalTimestamp(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")} ${date.getHours() % 12 || 12}:${String(date.getMinutes()).padStart(2, "0")} ${date.getHours() >= 12 ? "pm" : "am"}`;
}

function flagValue(args, name) {
  const inline = args.find((arg) => arg.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

function getRepositoryArg(args) {
  const skipped = new Set(["--title", "-t", "--database-update", "--start"]);
  for (let index = 0; index < args.length; index += 1) {
    if (skipped.has(args[index])) { index += 1; continue; }
    if (args[index].startsWith("--")) continue;
    if (index > 0 && skipped.has(args[index - 1])) continue;
    return args[index];
  }
  return null;
}

function parseTitleArg(argv) {
  const index = argv.findIndex((arg) => arg === "--title" || arg === "-t");
  if (index >= 0) return argv[index + 1] ?? "version update";
  return "version update";
}

function parseDatabaseUpdateArg(argv) {
  if (argv.includes("--no-database-update") || argv.includes("--no-db-update")) return false;
  if (argv.includes("--database-update") || argv.includes("--db-update")) return true;
  const value = flagValue(argv, "--database-update")?.toLowerCase();
  if (["yes", "true", "1"].includes(value)) return true;
  if (["no", "false", "0"].includes(value)) return false;
  return "auto";
}

async function ask(query, defaultValue = "") {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return (await rl.question(query)).trim() || defaultValue; } finally { rl.close(); }
}

function printDryRun(rootDir, title, options) {
  const plan = describeBump(rootDir, title, options);
  console.log(`\nDry run: version ${plan.currentVersion} -> ${plan.nextVersion}; release #${plan.reference}`);
  for (const file of plan.packageFiles) console.log(`  ${file.file}: ${file.currentVersion} -> ${file.nextVersion}`);
  for (const optional of ["pnpm-lock.yaml", "cx.app.json", "tauri.conf.json", "Cargo.toml"]) if (existsSync(resolve(rootDir, optional))) console.log(`  ${optional}: update in-repository version references`);
  console.log(`  Database update: ${plan.databaseUpdate.hasUpdate ? "Yes" : "No"} (${plan.databaseUpdate.mode})`);
  console.log(`  Commit subject: ${plan.subject}`);
  console.log("No files changed.\n");
}

async function main() {
  const args = process.argv.slice(2);
  const repoArg = getRepositoryArg(args);
  const repo = resolve(repoArg ?? process.cwd());
  const title = parseTitleArg(args);
  const options = { databaseUpdate: parseDatabaseUpdateArg(args), startVersion: flagValue(args, "--start") };
  const dryRun = args.includes("--dry-run");
  const yes = args.includes("--yes");
  if (dryRun && yes) throw new Error("Choose either --yes or --dry-run.");
  if (dryRun) { printDryRun(repo, title, options); return; }
  if (!yes) {
    const preview = await ask("Dry run first? (Y/n): ", "Y");
    if (!/^(?:n|no)$/iu.test(preview)) printDryRun(repo, title, options);
    if (!/^(?:y|yes)$/iu.test(await ask("Apply now? (y/N): ", "N"))) { console.log("Cancelled. No files changed."); return; }
  }
  const result = bumpNextVersion(repo, title, options);
  console.log(`Bumped ${result.currentVersion} -> ${result.nextVersion}`);
  console.log(`Release #${result.reference}; database update: ${result.databaseUpdate.hasUpdate ? "Yes" : "No"} (${result.databaseUpdate.mode}).`);
  console.log(`Commit subject: ${result.subject}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
