#!/usr/bin/env node

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { formatChangelogCommitSubject, parseLatestVersionedChangelogEntry, releaseReference } from "./changelog.mjs";
import { changedFilesSinceRelease, findWorkspacePackageFiles, isDatabaseUpdateFile } from "./version-bump.mjs";

const ROOT = resolve(import.meta.dirname, "..");

function readJson(file) { return JSON.parse(readFileSync(file, "utf8")); }
function escapeRegex(value) { return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"); }

function nestedFiles(rootDir) {
  const found = [];
  const walk = (dir) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (!entry.isDirectory() || [".git", "node_modules", ".pnpm", "dist", "build", "target", "templates"].includes(entry.name) || entry.name.startsWith(".temp")) continue;
      const child = join(dir, entry.name);
      for (const name of ["tauri.conf.json", "cx.app.json", "Cargo.toml"]) if (existsSync(join(child, name))) found.push(join(child, name));
      walk(child);
    }
  };
  walk(rootDir);
  return found;
}

export function checkVersions(rootDir = ROOT, commitArg) {
  const repo = resolve(rootDir);
  const failures = [];
  const rootPkg = readJson(join(repo, "package.json"));
  const version = String(rootPkg.version);
  const packages = findWorkspacePackageFiles(repo).map((file) => ({ file, pkg: readJson(file) }));
  const packageVersions = new Map(packages.filter(({ pkg }) => pkg.name).map(({ pkg }) => [pkg.name, version]));
  for (const { file, pkg } of packages) {
    if (pkg.version !== undefined && String(pkg.version) !== version) failures.push(`${relative(repo, file)} version is ${pkg.version}; expected ${version}.`);
    for (const group of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
      for (const [name, spec] of Object.entries(pkg[group] ?? {})) {
        if (!packageVersions.has(name) || /^(?:workspace:|file:|link:)/u.test(String(spec))) continue;
        const range = /^([~^]?)(\d+\.\d+\.\d+)$/u.exec(String(spec));
        if (!range) continue;
        const expected = `${range[1]}${version}`;
        if (spec !== expected) failures.push(`${relative(repo, file)} ${group}.${name} is ${spec}; expected ${expected}.`);
      }
    }
  }

  const lockFile = join(repo, "pnpm-lock.yaml");
  if (existsSync(lockFile)) {
    const lock = readFileSync(lockFile, "utf8");
    for (const { file, pkg } of packages) {
      if (!pkg.name) continue;
      const dir = relative(repo, dirname(file)).replaceAll("\\", "/") || ".";
      const importer = dir === "." ? "." : `./${dir}`;
      const section = new RegExp(`^  ${escapeRegex(importer)}:\\n([\\s\\S]*?)(?=^  [^ ]|^importers:|^packages:|^snapshots:|$(?![\\s\\S]))`, "mu").exec(lock)?.[1] ?? "";
      for (const group of ["dependencies", "devDependencies", "optionalDependencies"]) {
        for (const [name, spec] of Object.entries(pkg[group] ?? {})) {
          if (!packageVersions.has(name) || /^(?:workspace:|file:|link:)/u.test(String(spec))) continue;
          const range = /^([~^]?)(\d+\.\d+\.\d+)$/u.exec(String(spec));
          if (!range) continue;
          const escaped = escapeRegex(name);
          const actual = new RegExp(`^      ${escaped}:\\n        specifier: (.+)$`, "mu").exec(section)?.[1];
          const expected = `${range[1]}${version}`;
          if (actual !== expected) failures.push(`pnpm-lock.yaml ${importer} ${name} specifier is ${actual ?? "missing"}; expected ${expected}.`);
        }
      }
    }
  }

  const logPath = existsSync(join(repo, "assist", "documentation", "CHANGELOG.md"))
    ? join(repo, "assist", "documentation", "CHANGELOG.md") : join(repo, "CHANGELOG.md");
  if (existsSync(logPath)) {
    const content = readFileSync(logPath, "utf8");
    const stateStart = content.indexOf("## Version State");
    const nextHeading = stateStart < 0 ? -1 : content.indexOf("\n## ", content.indexOf("\n", stateStart) + 1);
    const state = stateStart < 0 ? "" : content.slice(stateStart, nextHeading < 0 ? content.length : nextHeading);
    const reference = releaseReference(version);
    for (const [label, expected] of [["Current version", version], ["Release tag", `v-${version}`], ["Changelog label", `v ${version}`], ["Reference", `#${reference}`]]) {
      if (!new RegExp(`^${escapeRegex(label)}:\\s*${escapeRegex(expected)}\\s*$`, "mu").test(state)) failures.push(`Version State ${label} must be ${expected}.`);
    }
    const latestStart = /^## v-(\d+\.\d+\.\d+)\s*$/mu.exec(content);
    const latestEnd = latestStart ? content.indexOf("\n## ", latestStart.index + latestStart[0].length) : -1;
    const latestVersion = latestStart?.[1];
    if (!latestVersion || latestVersion !== version) failures.push(`Newest changelog entry must be v-${version}.`);
    if (commitArg) {
      try {
        const expected = formatChangelogCommitSubject(parseLatestVersionedChangelogEntry(content));
        const actual = /^[0-9a-f]{7,40}$/iu.test(commitArg)
          ? execFileSync("git", ["show", "-s", "--format=%s", commitArg], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()
          : commitArg;
        if (actual !== expected) failures.push(`Commit subject '${actual}' must equal '${expected}'.`);
      } catch (error) { failures.push(`Could not check release commit: ${error instanceof Error ? error.message : String(error)}`); }
    }
    const db = latestStart ? content.slice(latestStart.index, latestEnd < 0 ? content.length : latestEnd) : "";
    if (!/^#### Database Changes\s*$/mu.test(db) || !/^- Database update: (?:Yes|No)\./mu.test(db) || !/^#### App Codebase Changes\s*$/mu.test(db)) failures.push("Newest changelog entry is missing a required release section or database line.");
    if (/^- Database update: Yes\./mu.test(db) && (!/^- Migration:\s*\S.+$/mu.test(db) || !/^- Existing data:\s*\S.+$/mu.test(db))) failures.push("Database update Yes must name the migration and explain existing-data handling.");
    const migrationFiles = changedFilesSinceRelease(repo).filter(isDatabaseUpdateFile);
    if (migrationFiles.length && !/^- Database update: Yes\./mu.test(db)) failures.push(`Migration files changed but database line says No: ${migrationFiles.join(", ")}.`);
  } else failures.push("No CHANGELOG.md found.");

  for (const file of nestedFiles(repo)) {
    if (file.endsWith("tauri.conf.json") || file.endsWith("cx.app.json")) {
      const data = readJson(file);
      if (data.version !== undefined && String(data.version) !== version) failures.push(`${relative(repo, file)} version is ${data.version}; expected ${version}.`);
    } else {
      const text = readFileSync(file, "utf8");
      const section = /^\[package\]([\s\S]*?)(?=^\[|$)/mu.exec(text)?.[1] ?? "";
      const actual = /^version\s*=\s*"([^"]+)"/mu.exec(section)?.[1];
      if (actual && actual !== version) failures.push(`${relative(repo, file)} version is ${actual}; expected ${version}.`);
    }
  }
  return { failures, rootVersion: version };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = process.argv[2] ? resolve(process.argv[2]) : ROOT;
  const result = checkVersions(target, process.argv[3]);
  if (result.failures.length) {
    console.error(`Version check failed for ${result.rootVersion}:`);
    for (const failure of result.failures) console.error(`- ${failure}`);
    process.exitCode = 1;
  } else console.log(`Version check passed for ${result.rootVersion}.`);
}
