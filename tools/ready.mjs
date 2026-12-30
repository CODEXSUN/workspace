#!/usr/bin/env node

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parseTaskChange, taskChangePaths } from "./task-change.mjs";

const SECRET_PATTERNS = [
  ["private key", /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/u],
  ["GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{30,})\b/u],
  ["AWS access key", /\bAKIA[A-Z0-9]{16}\b/u],
  [
    "credential assignment",
    /\b(?:api[_-]?key|client[_-]?secret|access[_-]?token|password)\s*[:=]\s*["'](?!change[-_ ]?me|your[-_ ]|example|\$\{)[A-Za-z0-9/+._=-]{16,}["']/iu,
  ],
];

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

export function isProtectedSecretPath(file) {
  const normalized = file.replaceAll("\\", "/");
  return /(?:^|\/)\.env(?:$|\.(?!example$))/iu.test(normalized) || /\.(?:pem|p12|pfx|key)$/iu.test(normalized);
}

export function scanSecrets(files, read = (file) => readFileSync(file, "utf8")) {
  const findings = [];
  for (const file of files) {
    if (isProtectedSecretPath(file)) {
      findings.push(`${file}: credential or private-key file is in the candidate change.`);
      continue;
    }
    let content;
    try {
      content = read(file);
    } catch (error) {
      findings.push(
        `${file}: could not read changed file (${error instanceof Error ? error.message : String(error)}).`,
      );
      continue;
    }
    if (Buffer.byteLength(content, "utf8") > 2_000_000) {
      findings.push(`${file}: changed file exceeds the 2 MB secret-scan limit.`);
      continue;
    }
    if (content.includes("\0")) continue;
    for (const [kind, pattern] of SECRET_PATTERNS) {
      if (pattern.test(content)) findings.push(`${file}: possible ${kind}.`);
    }
  }
  return [...new Set(findings)];
}

export function supportsChangedTests(
  repo,
  pkg = JSON.parse(readFileSync(resolve(repo, "package.json"), "utf8")),
) {
  if (!pkg.scripts?.test) return false;
  for (const file of [
    "tools/test.ts",
    "tools/test.mjs",
    "tools/test.js",
    "scripts/test.ts",
    "scripts/test.mjs",
  ]) {
    const path = resolve(repo, file);
    if (
      existsSync(path) &&
      /(?:\.includes\(\s*["']--changed["']\s*\)|(?:arg|flag)\s*===?\s*["']--changed["']|--changed)/u.test(
        readFileSync(path, "utf8"),
      )
    )
      return true;
  }
  return false;
}

export function parseWorktrees(output) {
  return output
    .trim()
    .split(/\r?\n\r?\n/u)
    .filter(Boolean)
    .map((block) => {
      const path = /^worktree (.+)$/mu.exec(block)?.[1];
      const branch = /^branch refs\/heads\/(.+)$/mu.exec(block)?.[1];
      const detached = /^detached$/mu.test(block);
      return { path, branch, detached };
    })
    .filter((item) => item.path && item.branch && !item.detached);
}

function conflictsFrom(output) {
  return [...output.matchAll(/^CONFLICT \([^\r\n]*?\): .*? in (.+)$/gmu)].map((match) =>
    match[1].trim(),
  );
}

function taskChangesInRef(repo, ref) {
  const result = gitResult(repo, ["ls-tree", "-r", "--name-only", ref, "--", "assist/changes"]);
  if (result.code !== 0) return [];
  return taskChangePaths(result.stdout.split(/\r?\n/u).filter(Boolean));
}

export function worktreeChecks(repo, currentRef) {
  const entries = parseWorktrees(git(repo, ["worktree", "list", "--porcelain"]));
  const checked = [];
  for (const entry of entries) {
    if (
      resolve(entry.path).toLowerCase() === resolve(repo).toLowerCase() ||
      !entry.branch.startsWith("worktree/")
    )
      continue;
    const taskFiles = taskChangesInRef(repo, entry.branch);
    if (!taskFiles.length) continue;
    for (const file of taskFiles) {
      const task = basename(file, ".md");
      const result = gitResult(repo, [
        "merge-tree",
        "--write-tree",
        "--name-only",
        currentRef,
        entry.branch,
      ]);
      const paths = conflictsFrom(`${result.stdout}\n${result.stderr}`);
      if (result.code === 0) checked.push({ task, branch: entry.branch, conflicts: [] });
      else
        checked.push({
          task,
          branch: entry.branch,
          conflicts: paths.length ? paths : ["merge-tree failed"],
        });
    }
  }
  return checked;
}

function reportCommitContent(body) {
  const heading = /^[ \t]*(?:#{1,6}[ \t]+)?Commit\b[ \t]*:?[ \t]*([^\r\n]*)\r?$/im;
  const match = heading.exec(body);
  if (!match) return null;
  const start = match.index + match[0].length;
  const next = /^[ \t]*(?:#{1,6}[ \t]+)?(?:Changes|Checks|Assumptions|Open)\b[^\r\n]*$/gim;
  next.lastIndex = start;
  const end = next.exec(body)?.index ?? body.length;
  return [match[1] ?? "", body.slice(start, end)].join("\n").trim();
}

function reportHasExplicitNoCode(body) {
  const content = reportCommitContent(body);
  const noCode = content === null ? null : /^(?:[-*]\s*)?(?:none|no code|review-only)(?:\s*\(([^()\r\n]*)\))?[.!]?$/iu.exec(content);
  return noCode !== null && !/\b[\da-f]{7,64}\b/iu.test(noCode[1] ?? "");
}

function reportCommitHashes(body) {
  const content = reportCommitContent(body);
  if (content === null) return [];
  if (/^(?:[-*]\s*)?(?:none|no code|review-only)\b/iu.test(content)) return [];
  const hashes = [...new Set(content.match(/\b[\da-f]{7,64}\b/giu) ?? [])].map((hash) => hash.toLowerCase());
  if (!hashes.length) return [];
  const rest = content.replace(/\b[\da-f]{7,64}\b/giu, "")
    .replace(/\s*\([^()\r\n]*\)/gu, "")
    .replace(/\bon\s+[\w./\\-]+/giu, "")
    .replace(/[\s`*_>#:-]/gu, "");
  return rest ? [] : hashes;
}

export function repositoryName(repo) {
  const common = gitResult(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (common.code !== 0)
    throw new Error("Git could not locate this repository's common directory.");
  const main = dirname(resolve(common.stdout.trim()));
  for (let dir = dirname(main); dir !== dirname(dir); dir = dirname(dir)) {
    if (existsSync(resolve(dir, "pnpm-workspace.yaml")))
      return relative(dir, main).replaceAll("\\", "/") || ".";
  }
  return existsSync(resolve(main, "pnpm-workspace.yaml")) ? "." : null;
}

export async function pendingTaskChecks(repo, currentRef, client) {
  if (!client?.listThreads || !client?.getThread)
    throw new Error("Coditz task-state client is unavailable; waiting-task state is unknown.");
  const listed = await client.listThreads();
  if (!Array.isArray(listed))
    throw new Error("Coditz returned an invalid thread list; waiting-task state is unknown.");
  const reviewTasks = listed.filter((thread) => thread?.status === "review");
  const repoName = repositoryName(repo);
  const checked = [];
  for (const listedThread of reviewTasks) {
    const number = String(listedThread.number ?? (listedThread.id ? `T${listedThread.id}` : ""));
    if (!/^T\d+$/i.test(number))
      throw new Error("Coditz returned a review task without a valid number; state is unknown.");
    const task = await client.getThread(number);
    if (task?.status !== "review" || !Number.isInteger(Number(task.assignment_round)))
      throw new Error(`${number}: current review round is unavailable; task state is unknown.`);
    const messages = Array.isArray(task.messages) ? task.messages : null;
    if (!messages)
      throw new Error(`${number}: current-round report is unavailable; task state is unknown.`);
    const reports = messages.filter((message) => message?.kind === "report");
    const report = reports.at(-1);
    if (!report || typeof report.body !== "string")
      throw new Error(`${number}: current-round report is unavailable; task state is unknown.`);
    const reportRound = report.assignment_round ?? report.round;
    if (!Number.isInteger(Number(reportRound)))
      throw new Error(`${number}: latest report round is unavailable; task state is unknown.`);
    if (Number(reportRound) !== Number(task.assignment_round))
      throw new Error(
        `${number}: latest report does not match assignment round ${task.assignment_round}.`,
      );
    const parts = task.imerge?.parts;
    if (parts !== undefined && !Array.isArray(parts))
      throw new Error(`${number}: report repository evidence is invalid; task state is unknown.`);
    const relevant = (parts ?? []).some((part) => part?.repo === repoName);
    const provesOtherRepository =
      Array.isArray(parts) &&
      parts.length > 0 &&
      parts.every((part) => typeof part?.repo === "string" && part.repo && part.repo !== repoName);
    if (reportHasExplicitNoCode(report.body)) continue;
    if (!relevant) {
      if (provesOtherRepository) continue;
      throw new Error(
        `${number}: report repository evidence is unavailable or does not identify this repository; task state is unknown.`,
      );
    }
    const hashes = reportCommitHashes(report.body);
    const commits = hashes.flatMap((hash) => {
      const found = gitResult(repo, ["rev-parse", "--verify", `${hash}^{commit}`]);
      return found.code === 0 ? [found.stdout.trim()] : [];
    });
    if (!commits.length)
      throw new Error(
        `${number}: current report names ${repoName} but its commit is unavailable locally; conflict state is unknown.`,
      );
    const conflicts = [];
    for (const commit of [...new Set(commits)]) {
      const result = gitResult(repo, [
        "merge-tree",
        "--write-tree",
        "--name-only",
        currentRef,
        commit,
      ]);
      const paths = conflictsFrom(`${result.stdout}\n${result.stderr}`);
      if (result.code !== 0) conflicts.push(...(paths.length ? paths : ["merge-tree failed"]));
    }
    checked.push({ task: number, branch: repoName, conflicts: [...new Set(conflicts)] });
  }
  return checked;
}

export async function loadCoditzTaskClient(repo, workerName = process.env.DOOTZ_WORKER) {
  if (!workerName || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/u.test(workerName))
    throw new Error("Set DOOTZ_WORKER to the current worker name; caller identity is unknown.");
  let workspace = resolve(repo);
  let dootzRoot;
  while (workspace !== dirname(workspace)) {
    const candidate = resolve(workspace, "devkits", "dootz", "src");
    if (
      existsSync(resolve(workspace, "pnpm-workspace.yaml")) &&
      existsSync(resolve(candidate, "config.ts"))
    ) {
      dootzRoot = candidate;
      break;
    }
    workspace = dirname(workspace);
  }
  if (!dootzRoot)
    throw new Error(
      "The existing Dootz config and call helpers are unavailable; waiting-task state is unknown.",
    );
  const configPath = resolve(dootzRoot, "config.ts");
  const callPath = resolve(dootzRoot, "coditz.ts");
  if (!existsSync(configPath) || !existsSync(callPath))
    throw new Error(
      "The existing Dootz config and call helpers are unavailable; waiting-task state is unknown.",
    );
  const [{ loadConfig, getWorkerKey }, { call }] = await Promise.all([
    import(pathToFileURL(configPath).href),
    import(pathToFileURL(callPath).href),
  ]);
  const token = getWorkerKey(workerName);
  if (!token)
    throw new Error(`No Dootz key is configured for ${workerName}; waiting-task state is unknown.`);
  const { url } = loadConfig();
  const get = (path) => call(url, token, "GET", path);
  return {
    async listThreads() {
      const rows = [];
      let before;
      for (let page = 0; page < 100; page += 1) {
        const query = new URLSearchParams({ status: "review", limit: "200" });
        if (before) query.set("before", before);
        const batch = await get(`/threads?${query.toString()}`);
        if (!Array.isArray(batch)) throw new Error("Coditz returned an invalid thread page.");
        rows.push(...batch);
        if (batch.length < 200) return rows;
        const last = batch.at(-1);
        before = String(last?.number ?? (last?.id ? `T${last.id}` : ""));
        if (!/^T\d+$/i.test(before)) throw new Error("Coditz pagination cursor is unavailable.");
      }
      throw new Error("Coditz review list exceeded the safe pagination limit; state is unknown.");
    },
    getThread: (number) => get(`/threads/${encodeURIComponent(number)}`),
  };
}

function taskFiles(repo) {
  const folder = resolve(repo, "assist/changes");
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^T\d+\.md$/u.test(entry.name))
    .map((entry) => `assist/changes/${entry.name}`)
    .sort();
}

function nestedRepositories(repo) {
  const found = [];
  const skipped = new Set([
    ".git",
    "node_modules",
    ".pnpm",
    "dist",
    "build",
    "worktree",
    "worktrees",
    ".worktrees",
    ".turbo",
  ]);
  const visit = (dir, depth) => {
    if (depth < 0) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || skipped.has(entry.name) || entry.name.startsWith(".temp"))
        continue;
      const child = resolve(dir, entry.name);
      if (existsSync(resolve(child, ".git"))) found.push(child);
      else visit(child, depth - 1);
    }
  };
  visit(repo, 5);
  return found;
}

function nestedDirty(repo) {
  const issues = [];
  for (const nested of nestedRepositories(repo)) {
    const status = git(nested, ["status", "--porcelain", "--untracked-files=normal"])
      .split(/\r?\n/u)
      .filter(Boolean);
    const relativeRepo = relative(repo, nested).replaceAll("\\", "/");
    const unexpected = status.filter(
      (line) =>
        !(relativeRepo === "packages/ui" && /^(?:\?\? |\s*M\s+)assist\/props\.json$/u.test(line)),
    );
    if (unexpected.length) issues.push(`${relativeRepo}: ${unexpected.slice(0, 5).join(", ")}`);
  }
  return issues;
}

function changedFiles(repo, base, head) {
  return git(repo, [
    "diff",
    "--name-only",
    "--diff-filter=ACMRTUXB",
    "--no-renames",
    `${base}...${head}`,
    "--",
  ])
    .split(/\r?\n/u)
    .filter(Boolean);
}

export function checkMainSync(repo, branch) {
  const remote =
    gitResult(repo, ["config", "--get", `branch.main.remote`]).stdout.trim() || "origin";
  const mergeRef =
    gitResult(repo, ["config", "--get", "branch.main.merge"]).stdout.trim() || "refs/heads/main";
  const mainName = mergeRef.replace(/^refs\/heads\//u, "");
  const remoteRef = `refs/remotes/${remote}/${mainName}`;
  const hasRemote = gitResult(repo, ["remote", "get-url", remote]).code === 0;
  const fetch = hasRemote ? gitResult(repo, ["fetch", "--no-tags", remote, mainName]) : null;
  if (hasRemote && fetch.code !== 0)
    throw new Error(
      `Could not fetch newest ${remote}/${mainName}: ${(fetch.stderr || fetch.stdout).trim()}`,
    );
  const head = git(repo, ["rev-parse", "HEAD"]);
  const mainRef = hasRemote ? remoteRef : "refs/heads/main";
  const main = git(repo, ["rev-parse", mainRef]);
  const ahead = gitResult(repo, ["merge-base", "--is-ancestor", main, head]);
  if (ahead.code === 0)
    return { remote, mainName, remoteRef: mainRef, updated: false, localOnly: !hasRemote };
  const conflictCheck = gitResult(repo, ["merge-tree", "--write-tree", "--name-only", head, main]);
  if (conflictCheck.code !== 0) {
    const conflicts = conflictsFrom(`${conflictCheck.stdout}\n${conflictCheck.stderr}`);
    throw new Error(
      `Cannot take ${remote}/${mainName} into ${branch}; conflicts: ${conflicts.join(", ") || "merge-tree reported a conflict"}.`,
    );
  }
  const merged = gitResult(repo, ["merge", "--no-edit", mainRef]);
  if (merged.code !== 0)
    throw new Error(
      `Could not merge ${remote}/${mainName}: ${(merged.stderr || merged.stdout).trim()}`,
    );
  return { remote, mainName, remoteRef: mainRef, updated: true, localOnly: !hasRemote };
}

function commandResult(repo, command, args, label) {
  const started = performance.now();
  const result = spawnSync(command, args, {
    cwd: repo,
    encoding: "utf8",
    shell: process.platform === "win32",
    windowsHide: true,
    timeout: 30 * 60_000,
  });
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  const output = [result.stdout, result.stderr].filter(Boolean).join("\n").trim();
  return {
    label,
    passed: result.status === 0,
    seconds,
    detail:
      result.status === 0
        ? `${seconds}s`
        : `${seconds}s; ${output.split(/\r?\n/u).filter(Boolean).slice(-5).join(" | ") || result.error?.message || `exit ${result.status}`}`,
  };
}

function parseArgs(args) {
  const result = { repo: process.cwd(), report: null };
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--report") result.report = args[++index];
    else if (args[index] === "--help" || args[index] === "-h") result.help = true;
    else if (args[index].startsWith("-")) throw new Error(`Unknown option ${args[index]}.`);
    else if (result.repo === process.cwd()) result.repo = args[index];
    else throw new Error("Usage: pnpm ready [repo path] [--report report.md]");
  }
  return result;
}

export async function runReady({
  repo: inputRepo = process.cwd(),
  reportPath = null,
  coditzClient,
} = {}) {
  const repo = resolve(inputRepo);
  const lines = ["# pnpm ready", `- Repository: ${repo}`];
  const checks = [];
  const add = (label, passed, detail = "") => checks.push({ label, passed, detail });
  try {
    const top = resolve(git(repo, ["rev-parse", "--show-toplevel"]));
    if (top.toLowerCase() !== repo.toLowerCase())
      throw new Error(`Run ready at the repository root (${top}).`);
    const branch = git(repo, ["branch", "--show-current"]);
    if (!branch || branch === "main" || branch === "master")
      throw new Error("Run ready on a task worktree branch, never on main.");
    const status = git(repo, ["status", "--porcelain", "--untracked-files=normal"]);
    if (status)
      throw new Error(
        `Worktree has unsaved files: ${status.split(/\r?\n/u).slice(0, 8).join(", ")}`,
      );
    const childIssues = nestedDirty(repo);
    if (childIssues.length)
      throw new Error(`Nested worktrees have unsaved files: ${childIssues.join("; ")}`);
    const changes = taskFiles(repo);
    if (changes.length !== 1)
      throw new Error(
        `Expected one committed assist/changes/T<n>.md file; found ${changes.length}.`,
      );
    const metadata = parseTaskChange(changes[0], readFileSync(resolve(repo, changes[0]), "utf8"));
    add("Task change file", true, `${metadata.task}: ${metadata.title}`);
    add("Unsaved files", true, "none");

    const sync = checkMainSync(repo, branch);
    add(
      "Newest main",
      true,
      sync.updated
        ? `merged ${sync.remote}/${sync.mainName}`
        : `already includes ${sync.remote}/${sync.mainName}`,
    );
    const taskClient = coditzClient ?? (await loadCoditzTaskClient(repo));
    const related = await pendingTaskChecks(repo, "HEAD", taskClient);
    const conflicts = related.filter((entry) => entry.conflicts.length);
    add(
      "Other waiting task worktrees",
      conflicts.length === 0,
      related.length
        ? related
            .map(
              (entry) =>
                `${entry.task}: ${entry.conflicts.length ? `conflict ${entry.conflicts.join(", ")}` : "clean"}`,
            )
            .join("; ")
        : "no task is waiting for review",
    );

    const base = sync.remoteRef;
    const files = changedFiles(repo, base, "HEAD");
    const secretFindings = scanSecrets(files, (file) => readFileSync(resolve(repo, file), "utf8"));
    add(
      "Secret scan",
      secretFindings.length === 0,
      secretFindings.join("; ") || `scanned ${files.length} changed files`,
    );

    const manifest = JSON.parse(readFileSync(resolve(repo, "package.json"), "utf8"));
    const install =
      existsSync(resolve(repo, "pnpm-lock.yaml")) && !existsSync(resolve(repo, "node_modules/.bin"))
        ? commandResult(repo, "pnpm", ["install", "--frozen-lockfile"], "Frozen install")
        : null;
    if (install) add(install.label, install.passed, install.detail);
    const testArgs = supportsChangedTests(repo, manifest) ? ["test", "--changed"] : ["test"];
    const commands = [
      ...(manifest.scripts?.["ui:build"] ? [["Shared UI build", "ui:build"]] : []),
      ["Typecheck", "typecheck"],
      [supportsChangedTests(repo, manifest) ? "Changed tests" : "Full tests", ...testArgs],
      ["Build", "build"],
    ];
    for (const [label, ...args] of commands) {
      if (!manifest.scripts?.[args[0]]) {
        add(label, false, `required ${args[0]} script is missing; no verified parent coverage`);
        continue;
      }
      const result = commandResult(repo, "pnpm", args, label);
      add(label, result.passed, result.detail);
    }
    const finalStatus = git(repo, ["status", "--porcelain", "--untracked-files=normal"]);
    add(
      "Unsaved files after checks",
      finalStatus === "",
      finalStatus ? finalStatus.split(/\r?\n/u).slice(0, 8).join(", ") : "none",
    );
    const nestedAfter = nestedDirty(repo);
    add(
      "Nested worktrees after checks",
      nestedAfter.length === 0,
      nestedAfter.length ? nestedAfter.join("; ") : "none",
    );
  } catch (error) {
    add("Preflight", false, error instanceof Error ? error.message : String(error));
  }

  lines.push(
    ...checks.map(
      (check) =>
        `- ${check.passed ? "GREEN" : "RED"} — ${check.label}${check.detail ? `: ${check.detail}` : ""}`,
    ),
  );
  const passed = checks.every((check) => check.passed);
  lines.push(`- Result: ${passed ? "READY" : "NOT READY"}`);
  const report = `${lines.join("\n")}\n`;
  if (reportPath) {
    const target = resolve(repo, reportPath);
    const rel = relative(repo, target);
    if (isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`))
      throw new Error("--report must stay inside the repository.");
    writeFileSync(target, report, "utf8");
  }
  console.log(report.trimEnd());
  return { passed, report, checks };
}

async function main(args) {
  const options = parseArgs(args);
  if (options.help) {
    console.log(
      "Usage: pnpm ready [repo path] [--report report.md]\nFetch and merge newest main, check task worktree conflicts and secrets, build shared UI, run typecheck, changed tests (or the full suite), and build.",
    );
    return;
  }
  const result = await runReady({ repo: options.repo, reportPath: options.report });
  if (!result.passed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`pnpm ready: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
