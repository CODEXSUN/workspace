import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fetchAndRebase, isProtectedPath, parsePorcelainStatus } from "./github-helper.mjs";
import { fileURLToPath } from "node:url";

const helperPath = fileURLToPath(new URL("./github-helper.mjs", import.meta.url));

const git = (repo, ...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const configure = (repo) => { git(repo, "config", "user.name", "Release Test"); git(repo, "config", "user.email", "release-test@example.invalid"); };

async function cliFixture(withRemote = false) {
  const parent = await mkdtemp(join(tmpdir(), "github-helper-cli-"));
  const repo = join(parent, "repo");
  await mkdir(repo);
  git(repo, "init", "-q", "-b", "main");
  configure(repo);
  await writeFile(join(repo, "package.json"), JSON.stringify({ name: "fixture", version: "1.0.1" }, null, 2) + "\n");
  await writeFile(join(repo, "a.txt"), "before\n");
  await mkdir(join(repo, "assist", "documentation"), { recursive: true });
  await writeFile(join(repo, "assist", "documentation", "CHANGELOG.md"), [
    "# Changelog", "", "## Version State", "Current version: 1.0.1", "Release tag: v-1.0.1", "Changelog label: v 1.0.1", "Reference: #1", "",
    "## v-1.0.1", "### [v 1.0.1] 2026-12-27 9:05 pm - Fixture release", "", "#### Database Changes", "", "- Database update: No.", "",
    "#### App Codebase Changes", "", "- Initial fixture release.", "",
  ].join("\n"));
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "#1 - Fixture release");
  let remote;
  if (withRemote) {
    remote = join(parent, "remote.git");
    git(parent, "init", "--bare", "-q", remote);
    git(repo, "remote", "add", "origin", remote);
    git(repo, "push", "-q", "-u", "origin", "main");
    git(remote, "symbolic-ref", "HEAD", "refs/heads/main");
  }
  return { parent, repo, remote };
}

function runCli(repo, ...args) {
  return spawnSync(process.execPath, [helperPath, repo, "--yes", ...args], { encoding: "utf8", timeout: 15000 });
}

async function remoteFixture() {
  const parent = await mkdtemp(join(tmpdir(), "github-helper-"));
  const remote = join(parent, "remote.git");
  const local = join(parent, "local");
  const writer = join(parent, "writer");
  await mkdir(local);
  git(parent, "init", "--bare", "-q", remote);
  git(local, "init", "-b", "main", "-q");
  configure(local);
  await writeFile(join(local, "shared.txt"), "base\n");
  git(local, "add", "."); git(local, "commit", "-qm", "base");
  git(local, "remote", "add", "origin", remote); git(local, "push", "-q", "-u", "origin", "main");
  git(remote, "symbolic-ref", "HEAD", "refs/heads/main");
  git(local, "branch", "--set-upstream-to=origin/main", "main");
  git(parent, "clone", "-q", remote, writer);
  configure(writer);
  return { parent, remote, local, writer };
}

test("protected paths are refused while regular source files remain allowed", () => {
  for (const file of [".env", "apps/app/.env.local", "client.key", "id_rsa", "db/dump.sql", "copy.bak", "backup/client.json", ".private-backup/file", "assets/client.pdf"]) assert.equal(isProtectedPath(file), true, file);
  for (const file of ["src/app.ts", "assist/documentation/CHANGELOG.md", "assets.ts"]) assert.equal(isProtectedPath(file), false, file);
});

test("NUL porcelain parsing keeps spaces and both sides of renames", () => {
  assert.deepEqual(parsePorcelainStatus(" M a.txt\0R  new name.txt\0old name.txt\0?? fresh file.txt\0"), [
    { status: " M", path: "a.txt", paths: ["a.txt"], untracked: false },
    { status: "R ", path: "new name.txt", paths: ["new name.txt", "old name.txt"], untracked: false },
    { status: "??", path: "fresh file.txt", paths: ["fresh file.txt"], untracked: true },
  ]);
});

test("github:now commits an ordinary first modified file in a no-remote repository", async () => {
  const fixture = await cliFixture();
  try {
    await writeFile(join(fixture.repo, "a.txt"), "after\n");
    const result = runCli(fixture.repo);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(git(fixture.repo, "log", "-1", "--format=%s"), "#1 - Fixture release");
    assert.match(git(fixture.repo, "show", "--format=", "--name-only", "HEAD"), /a\.txt/u);
  } finally { await rm(fixture.parent, { recursive: true, force: true }); }
});

test("github:now stages a rename with spaces and explicitly named new files", async () => {
  const fixture = await cliFixture();
  try {
    git(fixture.repo, "mv", "a.txt", "renamed file.txt");
    const rename = runCli(fixture.repo);
    assert.equal(rename.status, 0, rename.stdout + rename.stderr);
    assert.match(git(fixture.repo, "show", "--format=", "--name-status", "HEAD"), /R\d*\s+a\.txt\s+renamed file\.txt/u);
    await writeFile(join(fixture.repo, "new file.txt"), "new\n");
    const missingAdd = runCli(fixture.repo);
    assert.notEqual(missingAdd.status, 0);
    assert.match(missingAdd.stderr, /Name new files with --add/u);
    const added = runCli(fixture.repo, "--add", "new file.txt");
    assert.equal(added.status, 0, added.stdout + added.stderr);
    assert.match(git(fixture.repo, "show", "--format=", "--name-only", "HEAD"), /new file\.txt/u);
  } finally { await rm(fixture.parent, { recursive: true, force: true }); }
});

test("github:now refuses private untracked files", async () => {
  const fixture = await cliFixture();
  try {
    await writeFile(join(fixture.repo, ".env"), "PRIVATE=value\n");
    const result = runCli(fixture.repo, "--add", ".env");
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Refusing protected paths: \.env/u);
    assert.equal(git(fixture.repo, "log", "-1", "--format=%s"), "#1 - Fixture release");
  } finally { await rm(fixture.parent, { recursive: true, force: true }); }
});

test("github:now rebases and pushes through a throwaway bare remote", async () => {
  const fixture = await cliFixture(true);
  const writer = join(fixture.parent, "writer");
  try {
    git(fixture.parent, "clone", "-q", fixture.remote, writer);
    configure(writer);
    await writeFile(join(writer, "remote.txt"), "remote update\n");
    git(writer, "add", "."); git(writer, "commit", "-qm", "remote update"); git(writer, "push", "-q");
    await writeFile(join(fixture.repo, "a.txt"), "local reviewed update\n");
    const result = runCli(fixture.repo);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match((await readFile(join(fixture.repo, "remote.txt"), "utf8")), /remote update/u);
    assert.equal(git(fixture.repo, "rev-list", "--left-right", "--count", "HEAD...origin/main").split(/\s+/u)[0], "0");
    assert.match(git(fixture.remote, "log", "-1", "--format=%s", "refs/heads/main"), /^#1 - Fixture release$/u);
  } finally { await rm(fixture.parent, { recursive: true, force: true }); }
});

test("github:now stops without pushing when a bare-remote pull conflicts with reviewed work", async () => {
  const fixture = await cliFixture(true);
  const writer = join(fixture.parent, "writer");
  try {
    git(fixture.parent, "clone", "-q", fixture.remote, writer);
    configure(writer);
    await writeFile(join(writer, "a.txt"), "remote edit\n");
    git(writer, "add", "."); git(writer, "commit", "-qm", "remote edit"); git(writer, "push", "-q");
    const remoteHead = git(fixture.remote, "rev-parse", "refs/heads/main");
    await writeFile(join(fixture.repo, "a.txt"), "local edit\n");
    const result = runCli(fixture.repo);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Unmerged paths after pull/u);
    assert.equal(git(fixture.remote, "rev-parse", "refs/heads/main"), remoteHead);
  } finally { await rm(fixture.parent, { recursive: true, force: true }); }
});

test("repositories without an upstream skip the pull step", async () => {
  const parent = await mkdtemp(join(tmpdir(), "github-helper-no-upstream-"));
  try {
    git(parent, "init", "-q", "-b", "main");
    assert.deepEqual(await fetchAndRebase(parent, async () => assert.fail("must not ask without an upstream")), { upstream: null, behind: 0 });
  } finally { await rm(parent, { recursive: true, force: true }); }
});

test("remote-newer clean rebase preserves local uncommitted work", async () => {
  const fixture = await remoteFixture();
  try {
    await writeFile(join(fixture.writer, "remote.txt"), "from remote\n");
    git(fixture.writer, "add", "."); git(fixture.writer, "commit", "-qm", "remote update"); git(fixture.writer, "push", "-q");
    git(fixture.local, "fetch", "-q");
    assert.equal(git(fixture.local, "rev-list", "--count", "HEAD..origin/main"), "1", git(fixture.writer, "status", "-sb"));
    await writeFile(join(fixture.local, "shared.txt"), "local unstaged work\n");
    const result = await fetchAndRebase(fixture.local, async () => true);
    assert.ok(result.upstream, git(fixture.local, "status", "-sb"));
    assert.equal(result.behind, 1);
    assert.equal((await readFile(join(fixture.local, "remote.txt"), "utf8")).replaceAll("\r\n", "\n"), "from remote\n");
    assert.equal((await readFile(join(fixture.local, "shared.txt"), "utf8")).replaceAll("\r\n", "\n"), "local unstaged work\n");
  } finally { await rm(fixture.parent, { recursive: true, force: true }); }
});

test("remote-newer conflicting rebase aborts and keeps the local commit", async () => {
  const fixture = await remoteFixture();
  try {
    await writeFile(join(fixture.local, "shared.txt"), "local committed\n");
    git(fixture.local, "add", "."); git(fixture.local, "commit", "-qm", "local update");
    const localHead = git(fixture.local, "rev-parse", "HEAD");
    await writeFile(join(fixture.writer, "shared.txt"), "remote committed\n");
    git(fixture.writer, "add", "."); git(fixture.writer, "commit", "-qm", "remote update"); git(fixture.writer, "push", "-q");
    await assert.rejects(fetchAndRebase(fixture.local, async () => true), /stopped safely; nothing was pushed/u);
    assert.equal(git(fixture.local, "rev-parse", "HEAD"), localHead);
    assert.equal((await readFile(join(fixture.local, "shared.txt"), "utf8")).replaceAll("\r\n", "\n"), "local committed\n");
    assert.equal(git(fixture.local, "status", "--porcelain"), "");
  } finally { await rm(fixture.parent, { recursive: true, force: true }); }
});
