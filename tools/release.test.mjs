import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { formatChangelogCommitSubject, parseLatestVersionedChangelogEntry } from "./changelog.mjs";
import { checkRelease, nextReleaseNumber, nextVersion, prepareRelease } from "./release.mjs";

const runGit = (repo, ...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

async function fixture({ name = "sample", version = "1.0.0", rootLog = true } = {}) {
  const repo = await mkdtemp(resolve(tmpdir(), "release-fixture-"));
  const notes = join(repo, "release-notes.md");
  const log = [
    `# Changelog: ${name}`,
    "",
    "## 1.0.0 (2026-01-01)",
    "",
    "- Old release entry kept byte for byte.",
    "",
  ].join("\n");
  await writeFile(join(repo, "package.json"), `${JSON.stringify({ name, version }, null, 2)}\n`);
  if (rootLog) await writeFile(join(repo, "CHANGELOG.md"), log);
  else {
    await mkdir(join(repo, "assist", "documentation"), { recursive: true });
    await writeFile(join(repo, "assist", "documentation", "CHANGELOG.md"), log);
  }
  await writeFile(notes, "People can now open the release summary.\n");
  runGit(repo, "init", "-q");
  runGit(repo, "config", "user.name", "Release Test");
  runGit(repo, "config", "user.email", "release-test@example.invalid");
  runGit(repo, "add", "package.json", ...(rootLog ? ["CHANGELOG.md"] : ["assist/documentation/CHANGELOG.md"]));
  runGit(repo, "commit", "-qm", "Initial fixture");
  return { repo, notes, oldLog: log };
}

const prepare = (target, extra = {}) => prepareRelease(target.repo, {
  title: "Open the release summary",
  level: "fix",
  database: "no",
  notesPath: target.notes,
  ...extra,
});

test("release version levels increment fix and feature independently", () => {
  assert.equal(nextVersion("1.2.8", "fix"), "1.2.9");
  assert.equal(nextVersion("1.2.9", "feature"), "1.3.0");
  assert.throws(() => nextVersion("1.2", "fix"), /Unsupported version/u);
  assert.equal(nextReleaseNumber("ui", null), 4);
  assert.equal(nextReleaseNumber("coditz", null), 7);
  assert.equal(nextReleaseNumber("dootz", null), 15);
  assert.equal(nextReleaseNumber("mcp", null), 5);
});

test("new apps start at version 1.0.1 with a #1 log entry and printed first subject", async () => {
  const template = await readFile(new URL("../devkits/cx/templates/app/assist/documentation/CHANGELOG.md", import.meta.url), "utf8");
  const generator = await readFile(new URL("../devkits/cx/src/make-app.ts", import.meta.url), "utf8");
  assert.match(template, /Current version: \{\{VERSION\}\}[\s\S]*Reference: #1/u);
  assert.match(template, /\[v \{\{VERSION\}\}\] \{\{RELEASE_TIMESTAMP\}\} - Initialize \{\{APP_NAME\}\}/u);
  assert.match(generator, /First commit subject: #1 - Initialize \$\{values\.APP_NAME\}/u);
});

test("github commit subjects use the release reference instead of the patch version", () => {
  const entry = parseLatestVersionedChangelogEntry([
    "# Changelog",
    "## Version State",
    "Current version: 1.8.42",
    "Reference: #7",
    "## v-1.8.42",
    "### [v 1.8.42] 2026-12-27 9:05 pm - Keep release subjects consistent",
  ].join("\n"));
  assert.equal(formatChangelogCommitSubject(entry), "#7 - Keep release subjects consistent");
});

test("first release moves a root log, adds the standard state and preserves old entries", async () => {
  const target = await fixture();
  try {
    const result = await prepare(target);
    assert.equal(result.version, "1.0.1");
    assert.equal(result.reference, 1);
    assert.equal(result.subject, "#1 - Open the release summary");
    assert.equal(await readFile(join(target.repo, "package.json"), "utf8").then((text) => JSON.parse(text).version), "1.0.1");
    const log = await readFile(join(target.repo, "assist/documentation/CHANGELOG.md"), "utf8");
    assert.ok(log.includes("Reference: #1"));
    assert.ok(log.includes("## v-1.0.1"));
    assert.ok(log.includes(target.oldLog.slice(target.oldLog.indexOf("## 1.0.0"))));
    assert.equal(await readFile(join(target.repo, "CHANGELOG.md")).then(() => true, () => false), false);
    assert.equal((await checkRelease(target.repo, result.subject)).reference, 1);
    const staged = runGit(target.repo, "status", "--short");
    assert.match(staged, /CHANGELOG\.md/u);
  } finally { await rm(target.repo, { recursive: true, force: true }); }
});

test("next release follows the previous release commit and feature bump", async () => {
  const target = await fixture({ name: "coditz" });
  try {
    const first = await prepare(target);
    runGit(target.repo, "add", "-A");
    runGit(target.repo, "commit", "-qm", first.subject);
    const second = await prepare(target, { level: "feature", title: "Add a release summary", notesPath: target.notes });
    assert.equal(second.version, "1.1.0");
    assert.equal(second.reference, 2);
    assert.equal(second.subject, "#2 - Add a release summary");
    assert.equal((await checkRelease(target.repo, second.subject)).reference, 2);
  } finally { await rm(target.repo, { recursive: true, force: true }); }
});

test("release check rejects a wrong commit number and a missing format section", async () => {
  const target = await fixture();
  try {
    const result = await prepare(target);
    await assert.rejects(checkRelease(target.repo, "#8 - Open the release summary"), /Commit subject/u);
    const file = join(target.repo, "assist/documentation/CHANGELOG.md");
    const content = await readFile(file, "utf8");
    await writeFile(file, content.replace("#### App Codebase Changes", "#### App Changes"));
    await assert.rejects(checkRelease(target.repo, result.subject), /App Codebase Changes/u);
  } finally { await rm(target.repo, { recursive: true, force: true }); }
});

test("database release notes name a migration and existing-data handling", async () => {
  const target = await fixture();
  try {
    const migration = join(target.repo, "api", "src", "migrations", "001-add-summary.sql");
    await mkdir(join(target.repo, "api", "src", "migrations"), { recursive: true });
    await writeFile(migration, "SELECT 1;\n");
    await writeFile(target.notes, "Migration: api/src/migrations/001-add-summary.sql\nExisting data: existing rows remain unchanged.\nPeople can now save release summaries.\n");
    const result = await prepare(target, { database: "yes" });
    const log = await readFile(join(target.repo, "assist/documentation/CHANGELOG.md"), "utf8");
    assert.match(log, /Database update: Yes\./u);
    assert.match(log, /Migration: api\/src\/migrations\/001-add-summary\.sql/u);
    assert.equal((await checkRelease(target.repo, result.subject)).reference, 1);
  } finally { await rm(target.repo, { recursive: true, force: true }); }
});

test("empty and generic notes are refused without changing the repository", async () => {
  const target = await fixture();
  try {
    for (const note of ["", "updated files\n"]) {
      await writeFile(target.notes, note);
      await assert.rejects(prepare(target), /must describe/u);
    }
    assert.equal(await readFile(join(target.repo, "package.json"), "utf8").then((text) => JSON.parse(text).version), "1.0.0");
    assert.equal(await readFile(join(target.repo, "CHANGELOG.md"), "utf8"), target.oldLog);
  } finally { await rm(target.repo, { recursive: true, force: true }); }
});

test("concurrent release preparation allows one writer and refuses the other", async () => {
  const target = await fixture();
  try {
    const results = await Promise.allSettled([prepare(target), prepare(target)]);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(results.filter((result) => result.status === "rejected").length, 1);
    assert.match(String(results.find((result) => result.status === "rejected")?.reason), /already running/u);
  } finally { await rm(target.repo, { recursive: true, force: true }); }
});

