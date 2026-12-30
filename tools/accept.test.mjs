import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { acceptRelease, approvedWorktreeRoot } from "./accept.mjs";

const git = (cwd, ...args) =>
  execFileSync(
    "git",
    ["-c", "user.name=Release Test", "-c", "user.email=release@example.invalid", ...args],
    { cwd, encoding: "utf8", stdio: "ignore" },
  );
const put = (cwd, path, text) => {
  mkdirSync(join(cwd, path, ".."), { recursive: true });
  writeFileSync(join(cwd, path), text);
};

function fixture(t, { database = false, workerChangesVersion = false, secretHistory = false } = {}) {
  const parent = mkdtempSync(join(tmpdir(), "accept-release-"));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const remote = join(parent, "remote.git"),
    repo = join(parent, "repo");
  mkdirSync(repo);
  git(parent, "init", "-q", "--bare", "--initial-branch=main", remote);
  git(repo, "init", "-q", "-b", "main");
  execFileSync("git", ["config", "user.name", "Release Test"], { cwd: repo });
  execFileSync("git", ["config", "user.email", "release@example.invalid"], { cwd: repo });
  git(repo, "remote", "add", "origin", remote);
  put(repo, "package.json", JSON.stringify({ name: "release-fixture", version: "1.0.3" }, null, 2));
  put(
    repo,
    "assist/documentation/CHANGELOG.md",
    [
      "# Changelog",
      "",
      "## Version State",
      "",
      "Current version: 1.0.3",
      "Release tag: v-1.0.3",
      "Changelog label: v 1.0.3",
      "Reference: #3",
      "",
      "## v-1.0.3",
      "",
      "### [v 1.0.3] 2026-12-28 9:00 am - Initial release",
      "",
      "#### Database Changes",
      "",
      "- Database update: No.",
      "",
      "#### App Codebase Changes",
      "",
      "- Initial release.",
      "",
    ].join("\n"),
  );
  put(repo, "src/index.ts", "export const current = true;\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "#3 - Initial release");
  git(repo, "push", "-qu", "origin", "main");
  git(repo, "switch", "-qc", "worktree/T580");
  put(repo, "src/index.ts", "export const current = false;\n");
  if (database)
    put(
      repo,
      "apps/sample/migrations/001-change.sql",
      "ALTER TABLE sample ADD COLUMN active BOOLEAN;\n",
    );
  if (workerChangesVersion) {
    const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8"));
    pkg.version = "1.0.4";
    put(repo, "package.json", JSON.stringify(pkg, null, 2));
  }
  const change = [
    "Title: Accepted task release",
    `Database: ${database ? "Yes" : "No"}`,
    ...(database
      ? [
          "Migration: apps/sample/migrations/001-change.sql",
          "Existing data: Existing rows are unchanged.",
        ]
      : []),
    "",
    "Points:",
    "- Improve the shared release path.",
  ].join("\n");
  put(repo, "assist/changes/T580.md", change);
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "T580 implementation");
  if (secretHistory) {
    const synthetic = ["gh", "p_", "x".repeat(24)].join("");
    put(repo, "src/temporary-token.ts", `export const token = \"${synthetic}\";\n`);
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "temporary synthetic secret");
    rmSync(join(repo, "src/temporary-token.ts"));
    git(repo, "add", "-u");
    git(repo, "commit", "-qm", "remove temporary synthetic secret");
  }
  const candidate = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: repo,
    encoding: "utf8",
  }).trim();
  git(repo, "switch", "-q", "main");
  return { repo, remote, candidate };
}

test("release scratch root is the approved workspace worktree", () => {
  const workspace = join(tmpdir(), "workspace");
  const worktree = join(workspace, "worktree");
  assert.equal(approvedWorktreeRoot(workspace), worktree);
  assert.equal(approvedWorktreeRoot(join(workspace, "coditz")), worktree);
  assert.equal(approvedWorktreeRoot(join(worktree, "coditz-t580")), worktree);
});

test("accept serially fast-forwards a task, writes the next version and asks before a normal push", async (t) => {
  const { repo, remote, candidate } = fixture(t);
  const refused = await acceptRelease({
    repoPath: repo,
    commit: candidate,
    approver: "sutra",
    confirmPush: async () => false,
  });
  assert.equal(refused.accepted, true);
  assert.equal(refused.pushed, false);
  assert.equal(refused.version, "1.0.4");
  assert.equal(refused.subject, "#4 - Accepted task release");
  assert.equal(
    readFileSync(join(repo, "assist/documentation/CHANGELOG.md"), "utf8").includes(
      "Improve the shared release path.",
    ),
    true,
  );
  assert.equal(
    readFileSync(join(repo, "package.json"), "utf8").includes('"version": "1.0.4"'),
    true,
  );
  assert.equal(existsSync(join(repo, "assist/changes/T580.md")), false);
  const remoteHeadBeforePush = execFileSync("git", ["rev-parse", "refs/heads/main"], {
    cwd: remote,
    encoding: "utf8",
  }).trim();
  assert.notEqual(remoteHeadBeforePush, refused.commit);

  const approved = await acceptRelease({
    repoPath: repo,
    commit: candidate,
    approver: "ara",
    confirmPush: async () => true,
  });
  assert.equal(approved.alreadyAccepted, true);
  assert.equal(approved.pushed, true);
  assert.equal(
    execFileSync("git", ["rev-parse", "refs/heads/main"], { cwd: remote, encoding: "utf8" }).trim(),
    approved.commit,
  );
});

test("accept carries database details into the release and keeps the audit green", async (t) => {
  const { repo, candidate } = fixture(t, { database: true });
  const result = await acceptRelease({
    repoPath: repo,
    commit: candidate,
    approver: "zley",
    confirmPush: async () => false,
  });
  const changelog = readFileSync(join(repo, "assist/documentation/CHANGELOG.md"), "utf8");
  assert.equal(result.version, "1.0.4");
  assert.match(
    changelog,
    /Database update: Yes\.[\s\S]*Migration: apps\/sample\/migrations\/001-change\.sql[\s\S]*Existing data: Existing rows are unchanged\./u,
  );
});

test("accept refuses a changed HEAD after confirming the immutable release SHA", async (t) => {
  const { repo, candidate } = fixture(t);
  await assert.rejects(
    acceptRelease({
      repoPath: repo,
      commit: candidate,
      approver: "sutra",
      confirmPush: async () => {
        git(repo, "commit", "--allow-empty", "-m", "unapproved concurrent commit");
        return true;
      },
    }),
    /HEAD changed after push confirmation/u,
  );
});

test("accept retry does not push an old accepted SHA after HEAD advances", async (t) => {
  const { repo, candidate } = fixture(t);
  const first = await acceptRelease({ repoPath: repo, commit: candidate, approver: "sutra" });
  git(repo, "commit", "--allow-empty", "-m", "later local change");
  await assert.rejects(
    acceptRelease({
      repoPath: repo,
      commit: candidate,
      approver: "sutra",
      confirmPush: async () => true,
    }),
    /HEAD changed after push confirmation/u,
  );
  assert.notEqual(git(repo, "rev-parse", "HEAD"), first.commit);
});

test("accept works in a local-only repository without inventing a remote", async (t) => {
  const { repo, candidate } = fixture(t);
  git(repo, "remote", "remove", "origin");
  const result = await acceptRelease({
    repoPath: repo,
    commit: candidate,
    approver: "sutra",
    confirmPush: async () => {
      throw new Error("must not prompt");
    },
  });
  assert.equal(result.localOnly, true);
  assert.equal(result.pushed, false);
  assert.equal(
    execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim(),
    result.commit,
  );
});

test("accept refreshes its main stability baseline after fast-forwarding remote main", async (t) => {
  const { repo, candidate } = fixture(t);
  git(repo, "switch", "main");
  put(repo, "remote-update.txt", "remote moved\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "advance remote main");
  git(repo, "push", "-q", "origin", "main");
  git(repo, "fetch", "-q", "origin", "main");
  git(repo, "switch", "worktree/T580");
  git(repo, "merge", "--no-edit", "origin/main");
  const descendant = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
  assert.match(descendant, /^[0-9a-f]{40}$/iu);
  git(repo, "switch", "main");
  const result = await acceptRelease({
    repoPath: repo,
    commit: descendant,
    approver: "sutra",
    confirmPush: async () => false,
  });
  assert.equal(result.accepted, true);
  assert.equal(execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim(), result.commit);
  assert.equal(readFileSync(join(repo, "remote-update.txt"), "utf8").replaceAll("\r\n", "\n"), "remote moved\n");
});

test("new-release push scans removed secrets in outgoing commit history", async (t) => {
  const { repo, remote, candidate } = fixture(t, { secretHistory: true });
  const remoteBefore = git(remote, "rev-parse", "refs/heads/main");
  const failure = await acceptRelease({ repoPath: repo, commit: candidate, approver: "sutra", confirmPush: async () => true })
    .then(() => null, (error) => error);
  assert.match(failure?.message ?? "", /outgoing commit history failed the secret scan.*possible GitHub token/iu);
  assert.doesNotMatch(failure?.message ?? "", /ghp_[A-Za-z0-9]{20,}/u);
  assert.equal(git(remote, "rev-parse", "refs/heads/main"), remoteBefore);
});

test("retry push scans removed secrets in outgoing accepted history", async (t) => {
  const { repo, remote, candidate } = fixture(t, { secretHistory: true });
  const remoteBefore = git(remote, "rev-parse", "refs/heads/main");
  await acceptRelease({ repoPath: repo, commit: candidate, approver: "sutra", confirmPush: async () => false });
  const failure = await acceptRelease({ repoPath: repo, commit: candidate, approver: "ara", confirmPush: async () => true })
    .then(() => null, (error) => error);
  assert.match(failure?.message ?? "", /outgoing commit history failed the secret scan.*possible GitHub token/iu);
  assert.doesNotMatch(failure?.message ?? "", /ghp_[A-Za-z0-9]{20,}/u);
  assert.equal(git(remote, "rev-parse", "refs/heads/main"), remoteBefore);
});

test("release preparation failure leaves main and the task fragment untouched", async (t) => {
  const { repo, candidate } = fixture(t);
  git(repo, "config", "user.name", "");
  git(repo, "config", "user.email", "");
  const before = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
  await assert.rejects(acceptRelease({ repoPath: repo, commit: candidate, approver: "sutra" }));
  assert.equal(
    execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim(),
    before,
  );
  assert.doesNotThrow(() =>
    execFileSync("git", ["cat-file", "-e", `${candidate}:assist/changes/T580.md`], {
      cwd: repo,
      stdio: "ignore",
    }),
  );
});

test("accept refuses unauthorized callers and worker version edits before touching main", async (t) => {
  const unauthorized = fixture(t);
  const mainBefore = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: unauthorized.repo,
    encoding: "utf8",
  }).trim();
  await assert.rejects(
    acceptRelease({ repoPath: unauthorized.repo, commit: unauthorized.candidate, approver: "co2" }),
    /Only Sutra, Ara, or Zley/u,
  );
  assert.equal(
    execFileSync("git", ["rev-parse", "HEAD"], { cwd: unauthorized.repo, encoding: "utf8" }).trim(),
    mainBefore,
  );

  const versionEdit = fixture(t, { workerChangesVersion: true });
  await assert.rejects(
    acceptRelease({ repoPath: versionEdit.repo, commit: versionEdit.candidate, approver: "sutra" }),
    /changes the version in package\.json/u,
  );
  assert.equal(
    execFileSync("git", ["rev-parse", "HEAD"], { cwd: versionEdit.repo, encoding: "utf8" }).trim(),
    execFileSync("git", ["rev-parse", "main"], { cwd: versionEdit.repo, encoding: "utf8" }).trim(),
  );
});
