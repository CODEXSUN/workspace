#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import { access, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(import.meta.dirname, "..");
const LOG_PATH = join("assist", "documentation", "CHANGELOG.md");
const BASE_RELEASES = new Map([["ui", 3], ["coditz", 6], ["dootz", 14], ["mcp", 4]]);

const present = async (file) => access(file, fsConstants.F_OK).then(() => true, () => false);
const git = (repo, args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trimEnd();
const versionMatch = (value) => /^(\d+)\.(\d+)\.(\d+)$/u.exec(String(value));

export function nextVersion(version, level) {
  const match = versionMatch(version);
  if (!match) throw new Error(`Unsupported version format: ${version}`);
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (level === "fix") return `${major}.${minor}.${patch + 1}`;
  if (level === "feature") return `${major}.${minor + 1}.0`;
  throw new Error("--level must be fix or feature.");
}

export function nextReleaseNumber(repoName, currentReference) {
  const last = Number.isSafeInteger(currentReference) && currentReference > 0
    ? currentReference
    : (BASE_RELEASES.get(repoName.toLowerCase()) ?? 0);
  return last + 1;
}

function versionState(content) {
  const start = content.indexOf("## Version State");
  const headerEnd = start < 0 ? -1 : content.indexOf("\n", start);
  const nextHeading = headerEnd < 0 ? -1 : content.indexOf("\n## ", headerEnd + 1);
  const block = start < 0 ? "" : content.slice(headerEnd + 1, nextHeading < 0 ? content.length : nextHeading + 1);
  const current = /^Current version:\s*(\d+\.\d+\.\d+)\s*$/mu.exec(block)?.[1] ?? null;
  const tag = /^Release tag:\s*(v-\d+\.\d+\.\d+)\s*$/mu.exec(block)?.[1] ?? null;
  const label = /^Changelog label:\s*(v\s+\d+\.\d+\.\d+)\s*$/mu.exec(block)?.[1] ?? null;
  const reference = /^Reference:\s*#(\d+)\s*$/mu.exec(block)?.[1];
  return { current, tag, label, reference: reference === undefined ? null : Number(reference), block };
}

function logLocation(repo) {
  const documentation = join(repo, LOG_PATH);
  const root = join(repo, "CHANGELOG.md");
  return { documentation, root };
}

async function loadLog(repo) {
  const { documentation, root } = logLocation(repo);
  if (await present(documentation)) return { file: documentation, content: await readFile(documentation, "utf8"), moved: false };
  if (await present(root)) return { file: root, content: await readFile(root, "utf8"), moved: true };
  return { file: documentation, content: "# Changelog\n", moved: false };
}

function updateVersionState(content, version, reference, eol) {
  const fields = [
    `Current version: ${version}`,
    `Release tag: v-${version}`,
    `Changelog label: v ${version}`,
    `Reference: #${reference}`,
  ];
  const stateStart = content.indexOf("## Version State");
  if (stateStart < 0) {
    const titleEnd = content.indexOf("\n");
    const insertAt = titleEnd < 0 ? content.length : titleEnd + 1;
    const prefix = content.slice(0, insertAt);
    const suffix = content.slice(insertAt);
    const state = ["## Version State", "", ...fields].join(eol);
    return `${prefix}${eol}${state}${eol}${eol}${suffix}`;
  }
  const afterHeader = content.indexOf("\n", stateStart);
  const nextHeading = content.indexOf("\n## ", afterHeader < 0 ? stateStart : afterHeader + 1);
  const stateEnd = nextHeading < 0 ? content.length : nextHeading + 1;
  const block = content.slice(stateStart, stateEnd);
  const lines = block.split(/\r?\n/u);
  const stateLines = [lines[0] ?? "## Version State"];
  for (const line of lines.slice(1)) {
    if (/^Current version:/u.test(line)) stateLines.push(fields[0]);
    else if (/^Release tag:/u.test(line)) stateLines.push(fields[1]);
    else if (/^Changelog label:/u.test(line)) stateLines.push(fields[2]);
    else if (/^Reference:/u.test(line)) stateLines.push(fields[3]);
    else stateLines.push(line);
  }
  for (const field of fields) {
    const label = field.slice(0, field.indexOf(":"));
    if (stateLines.some((line) => line.startsWith(`${label}:`))) continue;
    stateLines.push(field);
  }
  return `${content.slice(0, stateStart)}${stateLines.join(eol)}${content.slice(stateEnd)}`;
}

function latestEntryStart(content) {
  const match = /^## (?:v-)?\d+\.\d+\.\d+(?:\s|$)/mu.exec(content);
  return match?.index ?? -1;
}

function localTimestamp(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hour = date.getHours();
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${year}-${month}-${day} ${hour % 12 || 12}:${minute} ${hour >= 12 ? "pm" : "am"}`;
}

function notesContent(text) {
  const trimmed = text.trim();
  if (!trimmed || /^(?:updated files|files updated|update files|nothing|no changes|misc|cleanup)\.?$/iu.test(trimmed)) {
    throw new Error("--notes must describe a user-visible or developer-visible change, not 'updated files'.");
  }
  return trimmed;
}

function parseDatabaseNotes(text, database) {
  if (database === "no") return { appNotes: text, migration: null, existingData: null };
  const migration = /^Migration:\s*(.+?)\s*$/imu.exec(text)?.[1]?.trim();
  const existingData = /^Existing data:\s*(.+?)\s*$/imu.exec(text)?.[1]?.trim();
  if (!migration || !existingData) {
    throw new Error("For --database yes, --notes must include 'Migration: <path>' and 'Existing data: <effect>'.");
  }
  const appNotes = text.replace(/^Migration:.*(?:\r?\n|$)/imu, "").replace(/^Existing data:.*(?:\r?\n|$)/imu, "").trim();
  if (!appNotes) throw new Error("--notes must include app codebase changes as well as database details.");
  return { appNotes, migration, existingData };
}

function bulletLines(text, eol) {
  return text.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean)
    .map((line) => `- ${line.replace(/^[-*]\s*/u, "")}`).join(eol);
}

function buildEntry({ version, title, database, migration, existingData, appNotes, eol }) {
  const databaseLines = database === "yes"
    ? [`- Database update: Yes.`, `- Migration: ${migration}`, `- Existing data: ${existingData}`]
    : [`- Database update: No.`];
  return [
    `## v-${version}`,
    "",
    `### [v ${version}] ${localTimestamp()} - ${title}`,
    "",
    "#### Database Changes",
    "",
    ...databaseLines,
    "",
    "#### App Codebase Changes",
    "",
    bulletLines(appNotes, eol),
    "",
  ].join(eol);
}

export async function prepareRelease(repoPath, options) {
  const repo = resolve(repoPath);
  const lockPath = join(repo, ".release-prepare.lock");
  try {
    await mkdir(lockPath);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "EEXIST") {
      throw new Error("Another release prepare is already running for this repository.");
    }
    throw error;
  }
  try {
    const packagePath = join(repo, "package.json");
    const pkg = JSON.parse(await readFile(packagePath, "utf8"));
    const title = String(options.title ?? "").trim();
    if (!title) throw new Error("--title is required.");
    if (!["fix", "feature"].includes(options.level)) throw new Error("--level must be fix or feature.");
    if (!["yes", "no"].includes(options.database)) throw new Error("--database must be yes or no.");
    if (!options.notesPath) throw new Error("--notes <file> is required.");
    const notePath = resolve(options.notesPath);
    const rawNotes = notesContent(await readFile(notePath, "utf8"));
    const notes = parseDatabaseNotes(rawNotes, options.database);
    const next = nextVersion(String(pkg.version), options.level);
    const log = await loadLog(repo);
    const eol = log.content.includes("\r\n") ? "\r\n" : "\n";
    const oldState = versionState(log.content);
    const reference = nextReleaseNumber(basename(repo), oldState.reference);
    let content = updateVersionState(log.content, next, reference, eol);
    const entry = buildEntry({ version: next, title, database: options.database, ...notes, eol });
    const entryIndex = latestEntryStart(content);
    if (entryIndex < 0) content = `${content.replace(/\s*$/u, "")}${eol}${eol}${entry}`;
    else content = `${content.slice(0, entryIndex)}${entry}${eol}${content.slice(entryIndex)}`;

    const docPath = join(repo, LOG_PATH);
    if (log.moved) {
      await mkdir(dirname(docPath), { recursive: true });
      git(repo, ["mv", "--", "CHANGELOG.md", LOG_PATH.replaceAll("\\", "/")]);
    }
    pkg.version = next;
    await writeFile(packagePath, `${JSON.stringify(pkg, null, 2)}\n`, "utf8");
    await writeFile(docPath, content, "utf8");
    const subject = `#${reference} - ${title}`;
    console.log(subject);
    return { version: next, reference, subject, logPath: LOG_PATH.replaceAll("\\", "/") };
  } finally {
    await rm(lockPath, { recursive: true, force: true });
  }
}

function parseNewestEntry(content) {
  const start = latestEntryStart(content);
  if (start < 0) throw new Error("Changelog has no versioned release entry.");
  const tail = content.slice(start);
  const heading = /^## (?:v-)?(\d+\.\d+\.\d+)\s*$/mu.exec(tail);
  const detail = /^### \[v\s+(\d+\.\d+\.\d+)\]\s+\d{4}-\d{2}-\d{2}\s+(?:[1-9]|1[0-2]):[0-5]\d\s+(?:am|pm)\s+-\s+(.+)\s*$/imu.exec(tail);
  if (!heading || !detail) throw new Error("Newest changelog entry does not follow the release format.");
  const nextEntry = tail.indexOf("\n## ", 1);
  const section = nextEntry < 0 ? tail : tail.slice(0, nextEntry);
  return { version: heading[1], title: detail[2]?.trim() ?? "", section };
}

function databaseChanged(repo, commit) {
  const looksLikeHash = commit && !commit.startsWith("#") && /^[0-9a-f]{7,40}$/iu.test(commit);
  let releaseCommit = looksLikeHash ? commit : null;
  if (!releaseCommit) {
    try {
      const headSubject = git(repo, ["log", "-1", "--format=%s"]);
      if (!commit || headSubject === commit) releaseCommit = "HEAD";
    } catch { /* release may be prepared in a non-git fixture */ }
  }
  const files = new Set();
  if (releaseCommit) {
    try {
      for (const file of git(repo, ["diff-tree", "--no-commit-id", "--name-only", "-r", releaseCommit]).split(/\r?\n/u)) if (file) files.add(file);
    } catch { /* an invalid commit is reported by the subject check */ }
  }
  if (!looksLikeHash) try {
    for (const file of git(repo, ["diff", "--name-only", "HEAD", "--"]).split(/\r?\n/u)) if (file) files.add(file);
  } catch { /* isolated fixture may not be a git repository */ }
  return [...files].filter((file) => /(?:^|\/)(?:migrations?|migration-manager|tenant-database|database)(?:\/|$)|(?:\.migration|\.schema)\.(?:ts|sql)$/iu.test(file));
}

function priorReleaseNumber(repo, currentReference, currentSubject, commitArg) {
  let subjects = [];
  try {
    const isCommit = commitArg && /^[0-9a-f]{7,40}$/iu.test(commitArg);
    const commit = isCommit ? `${commitArg}^` : "HEAD";
    subjects = git(repo, ["log", "--format=%s", "-n", "100", commit]).split(/\r?\n/u).filter(Boolean);
  } catch {
    try { subjects = git(repo, ["log", "--format=%s", "-n", "100"]).split(/\r?\n/u).filter(Boolean); } catch { /* fixtures without git use the documented baseline */ }
  }
  if (subjects[0] === currentSubject) subjects = subjects.slice(1);
  const prior = subjects.map((subject) => /^#(\d+) - /u.exec(subject)?.[1]).find(Boolean);
  if (prior) return Number(prior);
  return BASE_RELEASES.get(basename(repo).toLowerCase()) ?? 0;
}

export async function checkRelease(repoPath, commitArg) {
  const repo = resolve(repoPath);
  const { documentation } = logLocation(repo);
  if (!(await present(documentation))) throw new Error(`Release log must be at ${LOG_PATH.replaceAll("\\", "/")}; run release:prepare to move a root CHANGELOG.md.`);
  const [pkgText, content] = await Promise.all([readFile(join(repo, "package.json"), "utf8"), readFile(documentation, "utf8")]);
  const pkg = JSON.parse(pkgText);
  const state = versionState(content);
  const latest = parseNewestEntry(content);
  const failures = [];
  if (!state.current || state.current !== String(pkg.version)) failures.push(`Version State version must match package.json (${pkg.version}).`);
  if (state.tag !== `v-${pkg.version}`) failures.push(`Version State release tag must be v-${pkg.version}.`);
  if (state.label !== `v ${pkg.version}`) failures.push(`Version State changelog label must be v ${pkg.version}.`);
  if (!state.reference) failures.push("Version State must include Reference: #n.");
  if (latest.version !== String(pkg.version)) failures.push(`Newest log entry is ${latest.version}; package.json is ${pkg.version}.`);
  const sectionMatch = latest.section;
  if (!/^#### Database Changes\s*$/mu.test(sectionMatch)) failures.push("Newest entry is missing Database Changes.");
  if (!/^#### App Codebase Changes\s*$/mu.test(sectionMatch)) failures.push("Newest entry is missing App Codebase Changes.");
  const databaseLine = /^- Database update: (Yes|No)\./mu.exec(sectionMatch)?.[1];
  if (!databaseLine) failures.push("Database Changes must say 'Database update: Yes.' or 'Database update: No.'.");
  const migration = /^- Migration:\s*(.+)$/mu.exec(sectionMatch)?.[1]?.trim();
  const dataEffect = /^- Existing data:\s*(.+)$/mu.exec(sectionMatch)?.[1]?.trim();
  if (databaseLine === "Yes" && (!migration || !dataEffect)) failures.push("Database update Yes must name the migration and explain existing-data handling.");
  const migrationFiles = databaseChanged(repo, commitArg);
  if (migrationFiles.length && databaseLine !== "Yes") failures.push(`Migration files changed (${migrationFiles.join(", ")}) but the log says Database update: No.`);
  if (databaseLine === "Yes" && migration && !migrationFiles.length && !await present(resolve(repo, migration))) {
    failures.push(`Named migration does not exist: ${migration}.`);
  }

  let commitSubject = commitArg;
  if (!commitSubject) {
    try { commitSubject = git(repo, ["log", "-1", "--format=%s"]); }
    catch { failures.push("Could not read a commit subject; pass a commit hash or subject."); }
  } else if (!commitSubject.startsWith("#") && /^[0-9a-f]{7,40}$/iu.test(commitSubject)) {
    try { commitSubject = git(repo, ["show", "-s", "--format=%s", commitSubject]); }
    catch { failures.push(`Could not read commit ${commitArg}.`); }
  }
  const expectedSubject = state.reference ? `#${state.reference} - ${latest.title}` : "";
  if (commitSubject && commitSubject !== expectedSubject) failures.push(`Commit subject '${commitSubject}' must equal '${expectedSubject}'.`);
  if (state.reference) {
    const prior = priorReleaseNumber(repo, state.reference, commitSubject ?? "", commitArg);
    if (state.reference !== prior + 1) failures.push(`Release number #${state.reference} must be one higher than the previous release #${prior}.`);
  }
  if (failures.length) throw new Error(failures.join("\n"));
  return { version: String(pkg.version), reference: state.reference, title: latest.title, commitSubject };
}

async function isGitRepository(dir) {
  return present(join(dir, ".git"));
}

async function discoverRepositories(rootDir) {
  const workspace = basename(dirname(rootDir)) === "worktree" ? dirname(dirname(rootDir)) : rootDir;
  const repos = new Map([[resolve(rootDir), basename(rootDir) === "release-format" ? "workspace root" : "."]]);
  const direct = ["mcp", "cxserver"];
  for (const name of direct) {
    const dir = join(workspace, name);
    if (await isGitRepository(dir)) repos.set(resolve(dir), name);
  }
  for (const group of ["packages", "devkits", "apps"]) {
    const parent = join(workspace, group);
    let children = [];
    try { children = await readdir(parent, { withFileTypes: true }); } catch { continue; }
    for (const child of children) {
      if (!child.isDirectory()) continue;
      const dir = join(parent, child.name);
      if (await isGitRepository(dir)) repos.set(resolve(dir), `${group}/${child.name}`);
    }
  }
  return [...repos.entries()].map(([dir, name]) => ({ dir, name }));
}

async function pushed(repo) {
  try {
    const upstream = git(repo, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
    const counts = git(repo, ["rev-list", "--left-right", "--count", `HEAD...${upstream}`]).split(/\s+/u).map(Number);
    return counts[0] === 0 ? "yes" : "no";
  } catch { return "no"; }
}

export async function releaseStatus(rootDir = ROOT) {
  const repos = await discoverRepositories(resolve(rootDir));
  const rows = [];
  for (const { dir, name } of repos) {
    let version = "—", last = "—", place = "missing", follows = "no";
    try {
      const pkg = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
      version = String(pkg.version ?? "—");
    } catch { /* document-only repository */ }
    const locations = logLocation(dir);
    const file = await present(locations.documentation) ? locations.documentation : (await present(locations.root) ? locations.root : null);
    if (file) {
      place = relative(dir, file).replaceAll("\\", "/");
      try {
        const content = await readFile(file, "utf8");
        const state = versionState(content);
        if (state.reference !== null) last = `#${state.reference}`;
        else {
          const fallback = BASE_RELEASES.get(basename(dir).toLowerCase());
          if (fallback !== undefined) last = `#${fallback}`;
        }
        if (file === locations.documentation && state.current === version && state.tag === `v-${version}` && state.label === `v ${version}` && state.reference !== null) {
          const entry = parseNewestEntry(content);
          follows = entry.version === version && /^#### Database Changes\s*$/mu.test(entry.section) && /^#### App Codebase Changes\s*$/mu.test(entry.section) ? "yes" : "no";
        }
        if (name === "mcp") follows = /^# Changelog\b/u.test(content) && /^## \d{1,2} [A-Z][a-z]{2} \d{4}$/mu.test(content) && /^- #\d+ \S/mu.test(content) ? "yes" : "no";
      } catch { follows = "no"; }
    }
    rows.push({ name, version, last, place, follows, pushed: await pushed(dir) });
  }
  return rows;
}

export function formatStatusTable(rows) {
  const headings = ["Repository", "Version", "Last #", "Log place", "Format", "Pushed"];
  const values = rows.map((row) => [row.name, row.version, row.last, row.place, row.follows, row.pushed]);
  const widths = headings.map((heading, index) => Math.max(heading.length, ...values.map((row) => row[index].length)));
  const format = (row) => `| ${row.map((value, index) => value.padEnd(widths[index])).join(" | ")} |`;
  return [format(headings), `|-${widths.map((width) => "-".repeat(width)).join("-+-")}-|`, ...values.map(format)].join("\n");
}

function valueArg(args, flag) {
  const index = args.indexOf(flag);
  return index < 0 ? undefined : args[index + 1];
}

function usage() {
  console.log([
    "Usage:",
    "  pnpm release:prepare <repo folder> --title \"...\" --level fix|feature --database yes|no --notes <file>",
    "  pnpm release:check <repo folder> [commit hash or subject]",
    "  pnpm release:status",
    "For --database yes, the notes file must include 'Migration: <path>' and 'Existing data: <effect>' lines, plus app change notes.",
  ].join("\n"));
}

async function main(args) {
  const [command, repoArg, ...rest] = args;
  if (!command || command === "--help" || command === "help") return usage();
  if (command === "prepare") {
    if (!repoArg) throw new Error("release:prepare needs a repository folder.");
    const result = await prepareRelease(resolve(ROOT, repoArg), {
      title: valueArg(rest, "--title"), level: valueArg(rest, "--level"),
      database: valueArg(rest, "--database"), notesPath: valueArg(rest, "--notes"),
    });
    console.log(`Prepared ${result.version}; no commit, merge, tag or push was created.`);
    return;
  }
  if (command === "check") {
    if (!repoArg) throw new Error("release:check needs a repository folder.");
    const result = await checkRelease(resolve(ROOT, repoArg), rest[0]);
    console.log(`Release check passed: ${result.commitSubject} (${result.version}).`);
    return;
  }
  if (command === "status") {
    console.log(formatStatusTable(await releaseStatus(ROOT)));
    return;
  }
  throw new Error(`Unknown release command: ${command}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
