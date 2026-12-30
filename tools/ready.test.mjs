import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  checkMainSync,
  parseWorktrees,
  pendingTaskChecks,
  repositoryName,
  runReady,
  scanSecrets,
  supportsChangedTests,
  worktreeChecks,
} from "./ready.mjs";

const git = (cwd, ...args) =>
  execFileSync(
    "git",
    ["-c", "user.name=Ready Test", "-c", "user.email=ready@example.invalid", ...args],
    { cwd, encoding: "utf8" },
  ).trim();
const put = (cwd, path, content) => {
  mkdirSync(join(cwd, path, ".."), { recursive: true });
  writeFileSync(join(cwd, path), content);
};
function repoFixture(t) {
  const root = mkdtempSync(join(tmpdir(), "ready-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const remote = join(root, "remote.git"),
    repo = join(root, "repo");
  mkdirSync(repo);
  git(root, "init", "-q", "--bare", "--initial-branch=main", remote);
  git(repo, "init", "-q", "-b", "main");
  execFileSync("git", ["config", "user.name", "Ready Test"], { cwd: repo });
  execFileSync("git", ["config", "user.email", "ready@example.invalid"], { cwd: repo });
  git(repo, "remote", "add", "origin", remote);
  put(repo, "pnpm-workspace.yaml", "packages: []\n");
  put(repo, "base.txt", "base\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "base");
  git(repo, "push", "-qu", "origin", "main");
  return { root, remote, repo };
}

test("changed tests are selected only when the repo runner advertises the option", (t) => {
  const root = mkdtempSync(join(tmpdir(), "ready-test-option-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(supportsChangedTests(root, { scripts: { test: "tsx tools/test.ts" } }), false);
  put(
    root,
    "tools/test.ts",
    'const args = process.argv.slice(2); if (args.includes("--changed")) runChanged();\n',
  );
  assert.equal(supportsChangedTests(root, { scripts: { test: "tsx tools/test.ts" } }), true);
});

test("secret scan catches key material and credential assignments without flagging examples", () => {
  const token = ["gh", "p_", "x".repeat(24)].join("");
  const findings = scanSecrets(["src/token.ts", "README.md", ".env.example"], (file) => {
    if (file === "src/token.ts") return `export const token = "${token}";`;
    if (file === "README.md") return "Use API_KEY=your-example-value in local setup.";
    return "API_KEY=replace-me\n";
  });
  assert.deepEqual(findings, ["src/token.ts: possible GitHub token."]);
  let protectedRead = false;
  assert.match(scanSecrets([".env.local"], () => { protectedRead = true; return ""; })[0], /credential or private-key file/u);
  assert.equal(protectedRead, false);
});

test("secret scan fails closed for unreadable and oversized changed files", () => {
  assert.match(
    scanSecrets(["src/unreadable.ts"], () => {
      throw new Error("denied");
    })[0],
    /could not read changed file/u,
  );
  assert.match(scanSecrets(["src/large.ts"], () => "x".repeat(2_000_001))[0], /exceeds the 2 MB/u);
  assert.deepEqual(
    scanSecrets(["assets/image.bin"], () => "\0binary"),
    [],
  );
});

test("ready marks absent required scripts red in an integrated run", async (t) => {
  const { repo } = repoFixture(t);
  git(repo, "switch", "-qc", "worktree/T1");
  put(repo, "package.json", JSON.stringify({ name: "fixture", scripts: {} }));
  put(
    repo,
    "assist/changes/T1.md",
    "Title: Ready fixture\nDatabase: No\nPoints:\n- Check scripts\n",
  );
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "ready fixture");
  const result = await runReady({
    repo,
    coditzClient: { listThreads: async () => [], getThread: async () => null },
  });
  assert.equal(result.passed, false);
  assert.match(result.checks.find((item) => item.label === "Typecheck").detail, /missing/u);
  assert.match(result.checks.find((item) => item.label === "Build").detail, /missing/u);
});

test("worktree listing parser ignores detached heads", () => {
  const entries = parseWorktrees(
    "worktree C:/work/main\nHEAD abc\nbranch refs/heads/main\n\nworktree C:/work/task\nHEAD def\nbranch refs/heads/worktree/T580\n\nworktree C:/work/other\nHEAD ghi\ndetached\n",
  );
  assert.deepEqual(
    entries.map(({ branch }) => branch),
    ["main", "worktree/T580"],
  );
});

test("ready fast-forwards newest main into a clean task branch", (t) => {
  const { repo } = repoFixture(t);
  git(repo, "switch", "-qc", "worktree/T1");
  put(repo, "task.txt", "task\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "task");
  git(repo, "switch", "-q", "main");
  put(repo, "main-update.txt", "latest main\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "main update");
  git(repo, "push", "-q", "origin", "main");
  git(repo, "switch", "-q", "worktree/T1");
  const result = checkMainSync(repo, "worktree/T1");
  assert.equal(result.updated, true);
  assert.equal(
    readFileSync(join(repo, "main-update.txt"), "utf8").replaceAll("\r\n", "\n"),
    "latest main\n",
  );
  assert.equal(git(repo, "status", "--porcelain"), "");
});

test("ready reports main conflicts without starting a merge", (t) => {
  const { repo } = repoFixture(t);
  git(repo, "switch", "-qc", "worktree/T1");
  put(repo, "base.txt", "task edit\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "task edit");
  const taskHead = git(repo, "rev-parse", "HEAD");
  git(repo, "switch", "-q", "main");
  put(repo, "base.txt", "main edit\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "main edit");
  git(repo, "push", "-q", "origin", "main");
  git(repo, "switch", "-q", "worktree/T1");
  assert.throws(() => checkMainSync(repo, "worktree/T1"), /base\.txt/u);
  assert.equal(git(repo, "rev-parse", "HEAD"), taskHead);
  assert.equal(git(repo, "status", "--porcelain"), "");
});

test("ready names task branches and files that conflict with another waiting task", (t) => {
  const { repo } = repoFixture(t);
  git(repo, "switch", "-qc", "worktree/T1");
  put(repo, "shared.txt", "task one\n");
  put(repo, "assist/changes/T1.md", "Title: One\nDatabase: No\nPoints:\n- One\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "T1");
  const other = join(repo, "..", "other");
  git(repo, "worktree", "add", "-qb", "worktree/T2", other, "main");
  put(other, "shared.txt", "task two\n");
  put(other, "assist/changes/T2.md", "Title: Two\nDatabase: No\nPoints:\n- Two\n");
  git(other, "add", ".");
  git(other, "commit", "-qm", "T2");
  const results = worktreeChecks(repo, "HEAD");
  assert.equal(results.length, 1);
  assert.equal(results[0].task, "T2");
  assert.deepEqual(results[0].conflicts, ["shared.txt"]);
});

test("ready checks current review reports from Coditz and ignores closed, cancelled, and reworked tasks", async (t) => {
  const { repo } = repoFixture(t);
  git(repo, "switch", "-qc", "worktree/T1");
  put(repo, "task.txt", "task\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "task");
  const commit = git(repo, "rev-parse", "HEAD");
  const requested = [];
  const client = {
    async listThreads() {
      return [
        { number: "T2", status: "review" },
        { number: "T3", status: "closed" },
        { number: "T4", status: "cancelled" },
        { number: "T5", status: "working" },
      ];
    },
    async getThread(number) {
      requested.push(number);
      return {
        status: "review",
        assignment_round: 3,
        imerge: { parts: [{ repo: repositoryName(repo), state: "not_checked_yet", files: [] }] },
        messages: [
          { kind: "report", assignment_round: 2, body: `Commit\n- ${"f".repeat(40)}\n` },
          { kind: "report", assignment_round: 3, body: `Changes\nDone\n\nCommit: ${commit} (accepted release)\n` },
        ],
      };
    },
  };
  const results = await pendingTaskChecks(repo, "HEAD", client);
  assert.deepEqual(requested, ["T2"]);
  assert.deepEqual(results, [{ task: "T2", branch: ".", conflicts: [] }]);
  const multiline = {
    status: "review",
    assignment_round: 3,
    imerge: { parts: [{ repo: repositoryName(repo), state: "not_checked_yet", files: [] }] },
    messages: [{ kind: "report", assignment_round: 3, body: `Changes\nDone\n\nCommit\n- ${commit}\n` }],
  };
  assert.deepEqual(await pendingTaskChecks(repo, "HEAD", {
    listThreads: async () => [{ number: "T2", status: "review" }],
    getThread: async () => multiline,
  }), [{ task: "T2", branch: ".", conflicts: [] }]);
});

test("ready fails closed when a waiting report or current-round evidence is unavailable", async (t) => {
  const { repo } = repoFixture(t);
  git(repo, "switch", "-qc", "worktree/T1");
  const client = {
    async listThreads() {
      return [{ number: "T2", status: "review" }];
    },
    async getThread() {
      return { status: "review", assignment_round: 2, messages: [] };
    },
  };
  await assert.rejects(
    pendingTaskChecks(repo, "HEAD", client),
    /current-round report is unavailable/u,
  );
  await assert.rejects(pendingTaskChecks(repo, "HEAD", null), /client is unavailable/u);
});

test("ready fails closed when the latest report omits its assignment round", async (t) => {
  const { repo } = repoFixture(t);
  git(repo, "switch", "-qc", "worktree/T1");
  const commit = git(repo, "rev-parse", "HEAD");
  const client = {
    async listThreads() { return [{ number: "T2", status: "review" }]; },
    async getThread() {
      return {
        status: "review",
        assignment_round: 3,
        imerge: { parts: [{ repo: repositoryName(repo), state: "not_checked_yet", files: [] }] },
        messages: [{ kind: "report", body: `Changes\nDone\n\nCommit\n- ${commit}\n` }],
      };
    },
  };
  await assert.rejects(
    pendingTaskChecks(repo, "HEAD", client),
    /latest report round is unavailable/u,
  );
});

test("ready fails closed without repository evidence, but accepts explicit no-code and other-repo reports", async (t) => {
  const { repo } = repoFixture(t);
  git(repo, "switch", "-qc", "worktree/T1");
  const clientFor = (thread) => ({
    async listThreads() { return [{ number: "T2", status: "review" }]; },
    async getThread() { return thread; },
  });
  const missingParts = {
    status: "review",
    assignment_round: 2,
    messages: [{ kind: "report", assignment_round: 2, body: "Changes\nDocs only\n\nCommit\n- awaiting commit\n" }],
  };
  await assert.rejects(
    pendingTaskChecks(repo, "HEAD", clientFor(missingParts)),
    /report repository evidence is unavailable/u,
  );

  const noCode = {
    ...missingParts,
    messages: [{ kind: "report", assignment_round: 2, body: "Changes\nReview only\n\nCommit: none (reason)\n" }],
  };
  assert.deepEqual(await pendingTaskChecks(repo, "HEAD", clientFor(noCode)), []);
  const mixed = {
    ...missingParts,
    imerge: { parts: [{ repo: repositoryName(repo), state: "not_checked_yet", files: [] }] },
    messages: [{ kind: "report", assignment_round: 2, body: `Changes\nReview\n\nCommit: no code\n${"a".repeat(40)}\n` }],
  };
  await assert.rejects(pendingTaskChecks(repo, "HEAD", clientFor(mixed)), /commit is unavailable locally/u);
  const noCodeWithHash = {
    ...mixed,
    messages: [{ kind: "report", assignment_round: 2, body: `Commit: none (reason ${"a".repeat(40)})\n` }],
  };
  await assert.rejects(pendingTaskChecks(repo, "HEAD", clientFor(noCodeWithHash)), /commit is unavailable locally/u);
  const ambiguous = {
    ...mixed,
    messages: [{ kind: "report", assignment_round: 2, body: `Commit: ${"a".repeat(40)} with unexplained text\n` }],
  };
  await assert.rejects(pendingTaskChecks(repo, "HEAD", clientFor(ambiguous)), /commit is unavailable locally/u);

  const otherRepo = {
    ...missingParts,
    imerge: { parts: [{ repo: "packages/ui", state: "not_checked_yet", files: [] }] },
  };
  assert.deepEqual(await pendingTaskChecks(repo, "HEAD", clientFor(otherRepo)), []);
});
