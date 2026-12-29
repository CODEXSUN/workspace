#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, relative, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { formatChangelogCommitSubject, parseLatestVersionedChangelogEntry, releaseReference } from "./changelog.mjs";
import { acquireReleaseLock } from "./release-lock.mjs";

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
    let revisions;
    try { revisions = execGit(rootDir, ["log", ref, "--format=%H"]).split(/\r?\n/u).filter(Boolean); }
    catch { continue; /* this checkout may not have that ref */ }
    for (const commit of revisions) {
      const subject = execGit(rootDir, ["show", "-s", "--format=%s", commit]);
      if (!subject.startsWith("#") || !releaseMetadataChanged(rootDir, commit, subject)) continue;
      if (!/^#[\d.]+ - .+$/u.test(subject))
        throw new Error(`Malformed release subject at ${commit.slice(0, 12)}: ${subject}`);
      return commit;
    }
  }
  return null;
}

export function changedFilesSinceRelease(rootDir) {
  const root = resolve(rootDir);
  const accepted = lastReleaseCommit(root);
  if (accepted && !isAncestor(root, accepted, "HEAD"))
    throw new Error("Accepted main release baseline is not an ancestor of HEAD; refusing to audit a divergent history.");
  const releases = hasGitRoot(root) ? releaseCommitsSince(root, accepted, "HEAD") : [];
  const boundary = releases.at(-1)?.commit ?? accepted;
  return pendingChanges(root, boundary).map((change) => change.path);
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

const MODULE_MIGRATION = /^api\/src\/modules\/[^/]+\/[^/]+\.migration\.ts$/iu;
const MODULE_REGISTRY = new Set(["api/src/modules/index.ts", "api/src/migrations.ts"]);

function gitText(rootDir, args) {
  return execFileSync("git", args, { cwd: rootDir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
}

function hasGitRoot(rootDir) {
  try { gitText(rootDir, ["rev-parse", "--is-inside-work-tree"]); return true; }
  catch { return false; }
}

function parseNameStatus(output) {
  const parts = output.split("\0");
  const changes = [];
  for (let index = 0; index < parts.length;) {
    const status = parts[index++];
    if (!status) continue;
    const path = parts[index++];
    if (path) changes.push({ status: status[0], path });
  }
  return changes;
}

function treeChanges(rootDir, from, to) {
  if (from === to) return [];
  if (!from) return gitText(rootDir, ["ls-tree", "-r", "--name-only", "-z", to])
    .split("\0").filter(Boolean).map(path => ({ status: "A", path }));
  return parseNameStatus(gitText(rootDir, ["diff", "--no-renames", "--name-status", "-z", from, to, "--"]));
}

function pendingChanges(rootDir, boundary) {
  const changes = new Map();
  const add = (items) => { for (const change of items) changes.set(change.path, change); };
  if (boundary) {
    try { add(treeChanges(rootDir, boundary, "HEAD")); } catch { /* no usable committed baseline */ }
  } else {
    try { add(treeChanges(rootDir, null, "HEAD")); } catch { /* no committed tree yet */ }
  }
  try { add(parseNameStatus(gitText(rootDir, ["diff", "--no-renames", "--name-status", "-z", "HEAD", "--"]))); } catch { /* not a Git worktree */ }
  try {
    for (const path of gitText(rootDir, ["ls-files", "--others", "--exclude-standard", "-z"]).split("\0"))
      if (path) changes.set(path, { status: "A", path });
  } catch { /* not a Git worktree */ }
  return [...changes.values()];
}

function releaseCommitsSince(rootDir, base, head) {
  const range = base ? ["--ancestry-path", `${base}..${head}`] : [head];
  const revisions = execGit(rootDir, ["rev-list", "--reverse", "--topo-order", ...range]).split(/\r?\n/u).filter(Boolean);
  const releases = [];
  for (const commit of revisions) {
    const subject = execGit(rootDir, ["show", "-s", "--format=%s", commit]);
    if (!subject.startsWith("#") || !releaseMetadataChanged(rootDir, commit, subject)) continue;
    if (!/^#[\d.]+ - .+$/u.test(subject))
      throw new Error(`Malformed release subject at ${commit.slice(0, 12)}: ${subject}`);
    releases.push({ commit, subject });
  }
  return releases;
}

function releaseMetadataChanged(rootDir, commit, subject) {
  const parents = execGit(rootDir, ["rev-list", "--parents", "-n", "1", commit]).split(/\s+/u);
  const parent = parents[1] ?? null;
  const changes = parent
    ? treeChanges(rootDir, parent, commit)
    : parseNameStatus(gitText(rootDir, ["diff-tree", "--root", "--no-commit-id", "--name-status", "-r", "-z", commit]));
  for (const { path } of changes) {
    if (path === "package.json") {
      const beforeText = parent ? fileAt(rootDir, parent, path) : null;
      const afterText = fileAt(rootDir, commit, path);
      try {
        const beforeVersion = beforeText === null ? null : JSON.parse(beforeText).version;
        const afterVersion = afterText === null ? null : JSON.parse(afterText).version;
        if (typeof afterVersion === "string" && afterVersion !== beforeVersion) return true;
      } catch { /* malformed package metadata is not release evidence */ }
    }
    if (path === CHANGELOG_FILE || path === "CHANGELOG.md") {
      const beforeText = parent ? fileAt(rootDir, parent, path) : null;
      const afterText = fileAt(rootDir, commit, path);
      try {
        if (afterText !== null && afterText !== beforeText && formatChangelogCommitSubject(parseLatestVersionedChangelogEntry(afterText)) === subject) return true;
        const beforeVersion = beforeText === null ? null : parseLatestVersionedChangelogEntry(beforeText).version;
        const afterVersion = afterText === null ? null : parseLatestVersionedChangelogEntry(afterText).version;
        if (afterVersion && afterVersion !== beforeVersion) return true;
      } catch { /* package version changes still identify malformed releases */ }
    }
  }
  return false;
}

function isAncestor(rootDir, ancestor, revision) {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", ancestor, revision], { cwd: rootDir, stdio: "ignore" });
    return true;
  } catch { return false; }
}

function fileAt(rootDir, revision, path) {
  if (revision === "WORKTREE") {
    const fullPath = resolve(rootDir, path);
    return existsSync(fullPath) ? readFileSync(fullPath, "utf8") : null;
  }
  try { return gitText(rootDir, ["show", `${revision}:${path}`]); } catch { return null; }
}

function existsAt(rootDir, revision, path) {
  if (revision === "WORKTREE") return existsSync(resolve(rootDir, path));
  try { gitText(rootDir, ["cat-file", "-e", `${revision}:${path}`]); return true; } catch { return false; }
}

function appStateAt(rootDir, revision) {
  const content = fileAt(rootDir, revision, "cx.app.json");
  if (content === null) return null;
  try {
    const config = JSON.parse(content);
    if (!config || typeof config !== "object" || Array.isArray(config)) return null;
    if (Object.hasOwn(config, "entities") && !Array.isArray(config.entities)) return null;
    return {
      entities: (config.entities ?? []).filter((entity) => entity?.kind === "module"),
      server: existsAt(rootDir, revision, "api/src/server.ts"),
      moduleRegistry: existsAt(rootDir, revision, "api/src/modules/index.ts"),
      migrationRegistry: existsAt(rootDir, revision, "api/src/migrations.ts"),
    };
  } catch { return null; }
}

function changelogEntry(content) {
  const entry = parseLatestVersionedChangelogEntry(content);
  const heading = `## v-${entry.version}`;
  const start = content.indexOf(heading);
  if (start < 0 || (start > 0 && content[start - 1] !== "\n")) throw new Error(`Missing changelog section for ${entry.version}.`);
  const next = content.indexOf("\n## ", start + heading.length);
  const block = content.slice(start, next < 0 ? content.length : next);
  const database = block.match(/^#### Database Changes\s*\r?\n([\s\S]*?)(?=^#### |\s*$)/mu)?.[1] ?? "";
  const update = /^- Database update: (Yes|No)\./mu.exec(database)?.[1];
  if (!update) throw new Error(`Release ${entry.version} has no valid Database update declaration.`);
  return { ...entry, update: update === "Yes", block };
}

function databaseRegistryChanges(rootDir, from, to, changes) {
  const results = changes.filter((change) => MODULE_REGISTRY.has(change.path.replaceAll("\\", "/")));
  if (changes.some((change) => change.path.replaceAll("\\", "/") === "cx.app.json")) {
    const before = appStateAt(rootDir, from);
    const after = appStateAt(rootDir, to);
    if (!before || !after || JSON.stringify(before.entities) !== JSON.stringify(after.entities))
      results.push({ status: "M", path: "cx.app.json" });
  }
  return results;
}

function isDocumentedFullRuntimeRetirement(rootDir, from, to, changes, entry) {
  const before = appStateAt(rootDir, from);
  const after = appStateAt(rootDir, to);
  if (!before || !after || !before.entities.length || after.entities.length) return false;
  if (after.server || after.moduleRegistry || after.migrationRegistry) return false;
  if (!changes.some((change) => change.status === "D" && change.path.replaceAll("\\", "/") === "api/src/server.ts")) return false;
  if (!changes.some((change) => change.status === "D" && change.path.replaceAll("\\", "/") === "api/src/modules/index.ts")) return false;
  if (!changes.some((change) => change.path.replaceAll("\\", "/") === "cx.app.json")) return false;
  const migrationChanges = changes.filter((change) => isDatabaseUpdateFile(change.path));
  if (!migrationChanges.length || migrationChanges.some((change) => change.status !== "D" || !MODULE_MIGRATION.test(change.path.replaceAll("\\", "/")))) return false;
  return /retired local API/iu.test(entry.block) && /existing databases and historical Git refs are retained/iu.test(entry.block);
}

function databaseFilesForInterval(rootDir, from, to, changes, entry) {
  if (!entry.update && isDocumentedFullRuntimeRetirement(rootDir, from, to, changes, entry)) return [];
  const files = changes.filter((change) => isDatabaseUpdateFile(change.path)).map((change) => change.path);
  files.push(...databaseRegistryChanges(rootDir, from, to, changes).map((change) => change.path));
  return [...new Set(files)];
}

function releaseEntryAt(rootDir, commit, subject) {
  const content = fileAt(rootDir, commit, CHANGELOG_FILE);
  if (content === null) throw new Error(`Release ${commit.slice(0, 12)} has no ${CHANGELOG_FILE}.`);
  const entry = changelogEntry(content);
  if (formatChangelogCommitSubject(entry) !== subject)
    throw new Error(`Release ${commit.slice(0, 12)} subject does not match its changelog entry.`);
  return entry;
}

export function auditDatabaseReleaseHistory(rootDir, currentChangelog) {
  const root = resolve(rootDir);
  const failures = [];
  try { gitText(root, ["rev-parse", "--is-inside-work-tree"]); } catch { return { failures, intervals: [], pending: [] }; }
  const base = lastReleaseCommit(root);
  // A new app has no accepted marker yet. Audit its first release from the
  // empty tree, including initial migrations; never treat existing schema as
  // already checked just because it is committed on main.
  if (base && !isAncestor(root, base, "HEAD")) {
    failures.push("Cannot verify database changes because the accepted main release baseline is not an ancestor of HEAD.");
    return { failures, intervals: [], pending: [] };
  }
  let releases;
  try { releases = releaseCommitsSince(root, base, "HEAD"); }
  catch (error) { return { failures: [`Cannot read release history: ${error instanceof Error ? error.message : String(error)}`], intervals: [], pending: [] }; }
  const intervals = [];
  let previous = base;
  for (const release of releases) {
    try {
      if (previous) execFileSync("git", ["merge-base", "--is-ancestor", previous, release.commit], { cwd: root, stdio: "ignore" });
      const entry = releaseEntryAt(root, release.commit, release.subject);
      const changes = treeChanges(root, previous, release.commit);
      const files = databaseFilesForInterval(root, previous, release.commit, changes, entry);
      intervals.push({ from: previous, to: release.commit, reference: entry.reference, files, update: entry.update });
      if (files.length && !entry.update)
        failures.push(`Release #${entry.reference} says Database update: No, but its interval changed database sources or registry: ${files.join(", ")}.`);
      previous = release.commit;
    } catch (error) {
      failures.push(`Cannot verify release interval ending at ${release.commit.slice(0, 12)}: ${error instanceof Error ? error.message : String(error)}`);
      break;
    }
  }
  try {
    const content = currentChangelog ?? readFileSync(resolve(root, CHANGELOG_FILE), "utf8");
    const entry = changelogEntry(content);
    const changes = pendingChanges(root, previous);
    const files = databaseFilesForInterval(root, previous, "WORKTREE", changes, entry);
    if (files.length && !entry.update)
      failures.push(`Latest release #${entry.reference} says Database update: No, but changes since its boundary affect database sources or registry: ${files.join(", ")}.`);
    return { failures, intervals, pending: files };
  } catch (error) {
    failures.push(`Cannot verify pending database changes${base ? "" : " without an accepted release baseline or valid initial changelog"}: ${error instanceof Error ? error.message : String(error)}`);
    return { failures, intervals, pending: [] };
  }
}

function resolveDatabaseUpdate(rootDir, requested, changelog) {
  if (requested === true || requested === false) return { files: [], hasUpdate: requested, mode: "manual" };
  const root = resolve(rootDir);
  const accepted = lastReleaseCommit(root);
  if (accepted && !isAncestor(root, accepted, "HEAD"))
    throw new Error("Accepted main release baseline is not an ancestor of HEAD; refusing to estimate database changes.");
  const releases = hasGitRoot(root) ? releaseCommitsSince(root, accepted, "HEAD") : [];
  const boundary = releases.at(-1)?.commit ?? accepted;
  const changes = pendingChanges(root, boundary);
  let entry;
  try { entry = changelogEntry(changelog ?? readFileSync(resolve(root, CHANGELOG_FILE), "utf8")); }
  catch { entry = { update: false, block: "" }; }
  const files = databaseFilesForInterval(root, boundary, "WORKTREE", changes, entry);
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

function updateChangelog(rootDir, currentVersion, nextVersion, title, databaseUpdate, oldContent, cleanStart = false, release = {}) {
  const file = resolve(rootDir, CHANGELOG_FILE);
  const eol = getEol(oldContent);
  const reference = releaseReference(nextVersion);
  if (databaseUpdate.hasUpdate && (!release.migration || !release.existingData)) {
    throw new Error("Database update Yes requires Migration and Existing data details in the accepted task change file.");
  }
  let content = updateVersionState(oldContent, nextVersion, eol);
  const stamp = formatLocalTimestamp(new Date());
  const entry = [
    `## v-${nextVersion}`, "", `### [v ${nextVersion}] ${stamp} - ${title}`, "",
    "#### Database Changes", "", `- Database update: ${databaseUpdate.hasUpdate ? "Yes" : "No"}.`,
    ...(databaseUpdate.hasUpdate ? [`- Migration: ${release.migration}`, `- Existing data: ${release.existingData}`] : []), "",
    "#### App Codebase Changes", "", `- Bumped all repository packages to ${nextVersion}.`,
    ...(release.points ?? []).map((point) => `- ${String(point).replace(/^[-*]\s*/u, "").trim()}`).filter((line) => line !== "- "),
    ...(cleanStart ? [`- Numbering starts again; before: ${currentVersion}.`] : []), "",
  ].join(eol);
  const marker = content.search(/^## (?:v-)?\d+\.\d+\.\d+/mu);
  const insertAt = marker < 0 ? content.length : marker;
  content = `${content.slice(0, insertAt)}${entry}${eol}${content.slice(insertAt)}`;
  return { content, subject: `#${reference} - ${title}` };
}

export function bumpNextVersion(rootDir = process.cwd(), title = "version update", options = {}) {
  const repo = resolve(rootDir);
  const unlock = options.lockHeld ? () => {} : acquireReleaseLock(repo, "version bump");
  try {
    const { files, manifests, version: currentVersion } = versionInfo(repo);
    const logFile = resolve(repo, CHANGELOG_FILE);
    const rootLog = resolve(repo, "CHANGELOG.md");
    const oldLogFile = existsSync(logFile) ? logFile : rootLog;
    if (!existsSync(oldLogFile)) throw new Error(`No changelog found at ${CHANGELOG_FILE} or repository root.`);
    const oldLog = readFileSync(oldLogFile, "utf8");
    const next = nextVersion(currentVersion, oldLog, repo, options.startVersion);
    const databaseUpdate = resolveDatabaseUpdate(repo, options.databaseUpdate, oldLog);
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
    const changelog = updateChangelog(repo, currentVersion, next, title, databaseUpdate, oldLog, Boolean(options.startVersion), options);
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
  } finally { unlock(); }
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
    databaseUpdate: resolveDatabaseUpdate(repo, options.databaseUpdate, oldLog),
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
  const options = {
    databaseUpdate: parseDatabaseUpdateArg(args),
    startVersion: flagValue(args, "--start"),
    migration: flagValue(args, "--migration"),
    existingData: flagValue(args, "--existing-data"),
  };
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
