#!/usr/bin/env node

import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { checkVersions } from "./check-versions.mjs";
import { acquireReleaseLock } from "./release-lock.mjs";
import { isProtectedSecretPath, scanSecrets } from "./ready.mjs";
import { parseTaskChange, taskChangePaths } from "./task-change.mjs";
import { bumpNextVersion } from "./version-bump.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const ALLOWED_APPROVERS = new Set(["sutra", "ara", "zley"]);

function git(repo, args) {
  return execFileSync("git", args, {
    cwd: repo,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function gitResult(repo, args) {
  const result = spawnSync("git", args, { cwd: repo, encoding: "utf8", windowsHide: true });
  return { code: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function gitCheck(repo, args, message) {
  const result = gitResult(repo, args);
  if (result.code !== 0)
    throw new Error(
      `${message}: ${(result.stderr || result.stdout).trim() || `git exited ${result.code}`}`,
    );
  return result.stdout.trim();
}

function trackedStatus(repo) {
  return git(repo, ["status", "--porcelain", "--untracked-files=normal"]);
}

function mainTracking(repo) {
  const remote =
    gitResult(repo, ["config", "--get", "branch.main.remote"]).stdout.trim() || "origin";
  const merge =
    gitResult(repo, ["config", "--get", "branch.main.merge"]).stdout.trim() || "refs/heads/main";
  return {
    remote,
    merge,
    remoteRef: `refs/remotes/${remote}/${merge.replace(/^refs\/heads\//u, "")}`,
  };
}

function taskChangesAt(repo, commit) {
  const output = gitCheck(
    repo,
    ["ls-tree", "-r", "--name-only", commit, "--", "assist/changes"],
    "Could not read task change files",
  );
  const paths = taskChangePaths(output.split(/\r?\n/u).filter(Boolean));
  if (paths.length !== 1)
    throw new Error(
      `Candidate must contain exactly one assist/changes/T<n>.md file; found ${paths.length}.`,
    );
  const content = gitCheck(repo, ["show", `${commit}:${paths[0]}`], `Could not read ${paths[0]}`);
  return { path: paths[0], metadata: parseTaskChange(paths[0], content) };
}

function readFileAt(repo, revision, path) {
  const result = gitResult(repo, ["show", `${revision}:${path}`]);
  return result.code === 0 ? result.stdout : null;
}

function assertWorkerDidNotRelease(repo, base, candidate) {
  const changed = gitCheck(
    repo,
    ["diff", "--name-only", "--no-renames", `${base}...${candidate}`, "--"],
    "Could not inspect candidate changes",
  )
    .split(/\r?\n/u)
    .filter(Boolean);
  const changelogPaths = new Set(["CHANGELOG.md", "assist/documentation/CHANGELOG.md"]);
  const changelog = changed.find((file) => changelogPaths.has(file));
  if (changelog)
    throw new Error(
      `Worker candidate changes ${changelog}; release metadata is written by pnpm accept.`,
    );
  for (const file of changed.filter((path) => path.endsWith("package.json"))) {
    const before = readFileAt(repo, base, file);
    const after = readFileAt(repo, candidate, file);
    if (before === null || after === null) continue;
    try {
      const oldVersion = JSON.parse(before).version;
      const newVersion = JSON.parse(after).version;
      if (oldVersion !== newVersion)
        throw new Error(
          `Worker candidate changes the version in ${file}; pnpm accept assigns it at merge.`,
        );
    } catch (error) {
      if (error instanceof SyntaxError)
        throw new Error(`Cannot inspect ${file} in the candidate release.`);
      throw error;
    }
  }
  for (const file of changed.filter((path) => /(?:^|\/)README\.md$/iu.test(path))) {
    const before = readFileAt(repo, base, file) ?? "";
    const after = readFileAt(repo, candidate, file) ?? "";
    const releaseLines = (text) =>
      text
        .split(/\r?\n/u)
        .filter((line) =>
          /\b(?:version|release tag|changelog label)\b[\s:=v-]*\d+\.\d+\.\d+/iu.test(line),
        );
    if (JSON.stringify(releaseLines(before)) !== JSON.stringify(releaseLines(after)))
      throw new Error(
        `Worker candidate changes version text in ${file}; pnpm accept assigns it at merge.`,
      );
  }
}

export function approvedWorktreeRoot(repo) {
  for (let path = repo; ; path = dirname(path)) {
    if (basename(path).toLowerCase() === "worktree") return path;
    const parent = dirname(path);
    if (parent === path) break;
  }
  for (let path = repo; ; path = dirname(path)) {
    if (basename(path).toLowerCase() === "workspace") return join(path, "worktree");
    const parent = dirname(path);
    if (parent === path) break;
  }
  return join(dirname(repo), "worktree");
}

function blobAt(repo, revision, path) {
  const listed = gitResult(repo, ["ls-tree", "-r", "-z", revision, "--", `:(literal)${path}`]);
  if (listed.code !== 0) throw new Error("Could not inspect outgoing commit files; refusing to push.");
  const entry = listed.stdout.split("\0").find((row) => row.slice(row.indexOf("\t") + 1) === path);
  if (!entry) return null;
  const metadata = entry.slice(0, entry.indexOf("\t")).split(" ");
  if (metadata[1] !== "blob" || !/^[0-9a-f]{40,64}$/iu.test(metadata[2] ?? ""))
    throw new Error("Could not inspect outgoing commit objects; refusing to push.");
  return metadata[2];
}

function assertNoOutgoingSecrets(repo, base, approvedCommit) {
  const listed = gitResult(repo, ["rev-list", "--reverse", `${base}..${approvedCommit}`]);
  if (listed.code !== 0) throw new Error("Could not inspect outgoing commit history; refusing to push.");
  const findings = [];
  const scanned = new Set();
  for (const commit of listed.stdout.split(/\r?\n/u).filter(Boolean)) {
    const parents = gitResult(repo, ["show", "-s", "--format=%P", commit]);
    if (parents.code !== 0) throw new Error("Could not inspect outgoing commit history; refusing to push.");
    for (const parent of parents.stdout.trim().split(/\s+/u).filter(Boolean)) {
      const changed = gitResult(repo, ["diff-tree", "--no-commit-id", "--name-only", "-r", "-z", parent, commit]);
      if (changed.code !== 0) throw new Error("Could not inspect outgoing commit files; refusing to push.");
      for (const path of changed.stdout.split("\0").filter(Boolean)) {
        for (const revision of [parent, commit]) {
          const key = `${revision}:${path}`;
          if (scanned.has(key)) continue;
          scanned.add(key);
          const blob = blobAt(repo, revision, path);
          if (!blob) continue;
          if (isProtectedSecretPath(path)) {
            findings.push(...scanSecrets([path], () => {
              throw new Error("Protected credential file must not be read.");
            }));
            continue;
          }
          const content = gitResult(repo, ["cat-file", "blob", blob]);
          if (content.code !== 0) {
            findings.push(`${path}: could not read changed file (Git object unavailable).`);
            continue;
          }
          findings.push(...scanSecrets([path], () => content.stdout));
        }
      }
    }
  }
  if (findings.length)
    throw new Error(`Outgoing commit history failed the secret scan: ${[...new Set(findings)].slice(0, 5).join("; ")}`);
}

function pushCommand(repo, remote, mainName, approvedCommit, remoteMain) {
  const current = git(repo, ["rev-parse", "HEAD"]);
  if (current !== approvedCommit)
    throw new Error(
      `HEAD changed after push confirmation (${approvedCommit} -> ${current}); confirm the new release SHA before pushing.`,
    );
  assertNoOutgoingSecrets(repo, remoteMain, approvedCommit);
  const result = gitResult(repo, ["push", remote, `${approvedCommit}:refs/heads/${mainName}`]);
  if (result.code !== 0)
    throw new Error(
      `Push rejected; no force was attempted: ${(result.stderr || result.stdout).trim()}`,
    );
  return (result.stdout || result.stderr).trim();
}

function priorAcceptance(repo, candidate, task) {
  const output = gitResult(repo, ["log", "--format=%H%x00%B%x00", "--max-count=50", "HEAD"]);
  if (output.code !== 0) return null;
  const blocks = output.stdout.split("\0");
  for (let index = 0; index + 1 < blocks.length; index += 2) {
    const hash = blocks[index]?.trim();
    const body = blocks[index + 1] ?? "";
    if (
      new RegExp(`^Task: ${task}$`, "mu").test(body) &&
      new RegExp(`^Candidate: ${candidate}$`, "mu").test(body)
    )
      return hash;
  }
  return null;
}

function assertVersions(repo, commit) {
  const result = checkVersions(repo, commit);
  if (result.failures.length)
    throw new Error(
      `Version check failed for ${result.rootVersion}:\n- ${result.failures.join("\n- ")}`,
    );
  return result.rootVersion;
}

export async function acceptRelease({
  repoPath,
  commit,
  approver,
  confirmPush = async () => false,
  root = ROOT,
}) {
  const who = String(approver ?? process.env.CODEXSUN_RELEASE_APPROVER ?? "").toLowerCase();
  if (!ALLOWED_APPROVERS.has(who))
    throw new Error(
      "Only Sutra, Ara, or Zley may run pnpm accept. Set CODEXSUN_RELEASE_APPROVER in the authorized lead session.",
    );
  if (!repoPath || !commit || !/^[0-9a-f]{7,40}$/iu.test(commit))
    throw new Error("Usage: pnpm accept <repo> <commit>");
  const input = isAbsolute(repoPath) ? resolve(repoPath) : resolve(root, repoPath);
  const repo = resolve(git(input, ["rev-parse", "--show-toplevel"]));
  if (repo.toLowerCase() !== input.toLowerCase())
    throw new Error(`Repo path must name a Git repository root: ${repo}.`);
  if (trackedStatus(repo))
    throw new Error(
      `Refusing to accept from a dirty checkout: ${trackedStatus(repo).split(/\r?\n/u).slice(0, 6).join(", ")}`,
    );

  const unlock = acquireReleaseLock(repo, `pnpm accept by ${who}`);
  try {
    const branch = git(repo, ["branch", "--show-current"]);
    if (branch !== "main")
      throw new Error(
        `pnpm accept must run in the main checkout; current branch is ${branch || "detached"}.`,
      );
    const tracking = mainTracking(repo);
    const hasRemote = gitResult(repo, ["remote", "get-url", tracking.remote]).code === 0;
    const fetch = hasRemote
      ? gitResult(repo, [
          "fetch",
          "--no-tags",
          tracking.remote,
          tracking.merge.replace(/^refs\/heads\//u, ""),
        ])
      : { code: 1, stdout: "", stderr: "no configured remote" };
    if (hasRemote && fetch.code !== 0)
      throw new Error(
        `Could not fetch ${tracking.remote}/${tracking.merge}: ${(fetch.stderr || fetch.stdout).trim()}`,
      );
    const remoteMain = hasRemote ? git(repo, ["rev-parse", tracking.remoteRef]) : null;
    const mainBeforeSync = git(repo, ["rev-parse", "HEAD"]);
    if (hasRemote && mainBeforeSync !== remoteMain) {
      const remoteIsAncestor = gitResult(repo, [
        "merge-base",
        "--is-ancestor",
        remoteMain,
        mainBeforeSync,
      ]);
      if (remoteIsAncestor.code !== 0) {
        const localIsAncestor = gitResult(repo, [
          "merge-base",
          "--is-ancestor",
          mainBeforeSync,
          remoteMain,
        ]);
        if (localIsAncestor.code !== 0)
          throw new Error("Main diverges from its remote; refusing to rewrite or merge it.");
        gitCheck(repo, ["merge", "--ff-only", tracking.remoteRef], "Could not fast-forward main");
      }
    }
    // Capture the synchronized tip after a possible fast-forward. This is the
    // value whose stability is checked immediately before applying the release.
    const localMain = git(repo, ["rev-parse", "HEAD"]);

    const candidate = git(repo, ["rev-parse", `${commit}^{commit}`]);
    const candidateChange = taskChangesAt(repo, candidate);
    const prior = priorAcceptance(repo, candidate, "T\\d+");
    if (prior) {
      const version = assertVersions(repo, prior);
      if (!hasRemote)
        return {
          accepted: true,
          pushed: false,
          commit: prior,
          version,
          alreadyAccepted: true,
          localOnly: true,
        };
      const push = await confirmPush({
        remote: tracking.remote,
        branch: tracking.merge.replace(/^refs\/heads\//u, ""),
        commit: prior,
        version,
        alreadyAccepted: true,
      });
      if (!push)
        return { accepted: true, pushed: false, commit: prior, version, alreadyAccepted: true };
      const output = pushCommand(
        repo,
        tracking.remote,
        tracking.merge.replace(/^refs\/heads\//u, ""),
        prior,
        remoteMain,
      );
      return {
        accepted: true,
        pushed: true,
        commit: prior,
        version,
        alreadyAccepted: true,
        output,
      };
    }

    const candidateIsAncestor = gitResult(repo, ["merge-base", "--is-ancestor", candidate, "HEAD"]);
    const taskFileStillPresent = gitResult(repo, [
      "cat-file",
      "-e",
      `HEAD:${candidateChange.path}`,
    ]);
    if (candidateIsAncestor.code === 0 && taskFileStillPresent.code !== 0) {
      throw new Error(
        "Candidate is already in main but has no matching T<n> release trailer; refusing a second version bump.",
      );
    }
    const mainIsAncestor = gitResult(repo, ["merge-base", "--is-ancestor", "HEAD", candidate]);
    if (mainIsAncestor.code !== 0) {
      const check = gitResult(repo, [
        "merge-tree",
        "--write-tree",
        "--name-only",
        "HEAD",
        candidate,
      ]);
      const conflict = [
        ...`${check.stdout}\n${check.stderr}`.matchAll(/^CONFLICT \([^\r\n]*?\): .*? in (.+)$/gmu),
      ].map((item) => item[1]);
      throw new Error(
        `Candidate is not a fast-forward from current main; return it to ready/rebase. ${conflict.length ? `Conflicts: ${conflict.join(", ")}` : "No fast-forward ancestry."}`,
      );
    }
    const { path: changePath, metadata } = candidateChange;
    assertWorkerDidNotRelease(repo, "HEAD", candidate);
    const integrationRoot = approvedWorktreeRoot(repo);
    mkdirSync(integrationRoot, { recursive: true });
    const integration = mkdtempSync(join(integrationRoot, ".codexsun-release-"));
    let releaseCommit;
    let bump;
    try {
      gitCheck(
        repo,
        ["worktree", "add", "--detach", integration, "HEAD"],
        "Could not prepare release integration worktree",
      );
      gitCheck(
        integration,
        ["merge", "--ff-only", candidate],
        "Could not integrate the reviewed task commit",
      );
      gitCheck(integration, ["rm", "--", changePath], `Could not remove ${changePath}`);
      bump = bumpNextVersion(integration, metadata.title, {
        databaseUpdate: metadata.database === "yes",
        migration: metadata.migration,
        existingData: metadata.existingData,
        points: metadata.points,
        lockHeld: true,
      });
      const precheck = checkVersions(integration, bump.subject);
      if (precheck.failures.length)
        throw new Error(
          `Version check failed before release commit:\n- ${precheck.failures.join("\n- ")}`,
        );
      gitCheck(
        integration,
        ["add", "--", ...bump.packageFiles, "assist/documentation/CHANGELOG.md"],
        "Could not stage only generated release metadata",
      );
      gitCheck(
        integration,
        ["commit", "-m", bump.subject, "-m", `Task: ${metadata.task}\nCandidate: ${candidate}`],
        "Could not commit release metadata",
      );
      releaseCommit = git(integration, ["rev-parse", "HEAD"]);
      assertVersions(integration, releaseCommit);
      if (git(repo, ["rev-parse", "HEAD"]) !== localMain)
        throw new Error("Main moved while the release was prepared; no release was applied.");
      gitCheck(
        repo,
        ["merge", "--ff-only", releaseCommit],
        "Could not fast-forward main to the checked release",
      );
    } finally {
      gitResult(repo, ["worktree", "remove", "--force", integration]);
      rmSync(integration, { recursive: true, force: true });
    }
    const version = assertVersions(repo, releaseCommit);
    if (!hasRemote)
      return {
        accepted: true,
        pushed: false,
        commit: releaseCommit,
        version,
        task: metadata.task,
        subject: bump.subject,
        localOnly: true,
      };
    const push = await confirmPush({
      remote: tracking.remote,
      branch: tracking.merge.replace(/^refs\/heads\//u, ""),
      commit: releaseCommit,
      version,
      alreadyAccepted: false,
    });
    if (!push)
      return {
        accepted: true,
        pushed: false,
        commit: releaseCommit,
        version,
        task: metadata.task,
        subject: bump.subject,
      };
    const output = pushCommand(
      repo,
      tracking.remote,
      tracking.merge.replace(/^refs\/heads\//u, ""),
      releaseCommit,
      remoteMain,
    );
    return {
      accepted: true,
      pushed: true,
      commit: releaseCommit,
      version,
      task: metadata.task,
      subject: bump.subject,
      output,
    };
  } finally {
    unlock();
  }
}

async function askToPush(details) {
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new Error(
      "Interactive terminal input is required to push. The release commit is local and ready to push.",
    );
  const input = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (
      await input.question(
        `Push ${details.commit.slice(0, 12)} to ${details.remote}/${details.branch}? [y/N] `,
      )
    ).trim();
    return /^(?:y|yes)$/iu.test(answer);
  } finally {
    input.close();
  }
}

async function main(args) {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(
      "Usage: CODEXSUN_RELEASE_APPROVER=sutra|ara|zley pnpm accept <repo> <commit>\nRun in that repo's main checkout. Fast-forwards only, writes and checks the release, and asks before a normal push.",
    );
    return;
  }
  const [repo, commit] = args;
  const result = await acceptRelease({ repoPath: repo, commit, confirmPush: askToPush });
  console.log(
    `${result.pushed ? "Pushed" : "Accepted locally; push declined"}: ${result.subject ?? result.commit} (${result.version})${result.task ? `; ${result.task}` : ""}`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`pnpm accept: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
