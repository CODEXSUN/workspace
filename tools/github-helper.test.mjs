import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fetchAndRebase, isProtectedPath } from "./github-helper.mjs";

const git = (repo, ...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const configure = (repo) => { git(repo, "config", "user.name", "Release Test"); git(repo, "config", "user.email", "release-test@example.invalid"); };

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
