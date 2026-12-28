#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { platform } from "node:os";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { formatChangelogCommitSubject, readLatestVersionedChangelogEntry } from "./changelog.mjs";
import { checkVersions } from "./check-versions.mjs";
import { bumpNextVersion } from "./version-bump.mjs";

const ARGS = process.argv.slice(2);
const ROOT = resolve(ARGS[0] && !ARGS[0].startsWith("--") ? ARGS[0] : process.cwd());
const ADD_PATHS = new Set(ARGS.flatMap((arg, index) => arg === "--add" && ARGS[index + 1] ? ARGS[index + 1].split(",") : []));
const YES = ARGS.includes("--yes");

function runGit(args, opts = {}) {
  const stdio = opts.silent ? "pipe" : "inherit";
  const result = execFileSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    stdio,
    ...opts,
  });

  return result ? result.trim() : "";
}

export function parsePorcelainStatus(raw) {
  const fields = raw.split("\0");
  const entries = [];
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index];
    if (!field) continue;
    const status = field.slice(0, 2);
    if (field[2] !== " ") continue;
    const file = field.slice(3);
    const paths = [file];
    if (status.includes("R") || status.includes("C")) {
      const original = fields[++index];
      if (original) paths.push(original);
    }
    entries.push({ status, path: file, paths, untracked: status === "??" });
  }
  return entries;
}

function readGitStatus() {
  return parsePorcelainStatus(execFileSync("git", ["status", "--porcelain=v1", "-z", "--untracked-files=all"], { cwd: ROOT, encoding: "utf8" }));
}

function validateAndSelect(entries) {
  const conflicted = entries.filter((entry) => entry.status.includes("U") || entry.status === "AA" || entry.status === "DD").map((entry) => entry.path);
  if (conflicted.length) throw new Error(`Unmerged paths after pull; resolve them before committing: ${conflicted.join(", ")}`);
  const refused = [...new Set(entries.flatMap((entry) => entry.paths))].filter(isProtectedPath);
  if (refused.length) throw new Error(`Refusing protected paths: ${refused.join(", ")}`);
  const untracked = entries.filter((entry) => entry.untracked).map((entry) => entry.path);
  const unconfirmed = untracked.filter((file) => !ADD_PATHS.has(file));
  if (unconfirmed.length) throw new Error(`Name new files with --add: ${unconfirmed.join(", ")}`);
  return [...new Set(entries.map((entry) => entry.path))];
}

function runGitQuiet(args) {
  try {
    return runGit(args, { silent: true });
  } catch {
    return "";
  }
}

export function isProtectedPath(file) {
  const normalized = file.replaceAll("\\", "/");
  return /(?:^|\/)(?:\.env(?:\.|$)|\.private-backup(?:\/|$)|assets(?:\/|$)|backups?(?:\/|$))/iu.test(normalized) ||
    /(?:^|\/)[^/]*\.(?:pem|key|p12|pfx|p8|pub|crt|cer|der|sql(?:\.[^/]*)?|dump|sqlite\d*|db\d*|bak|backup|old|orig)$/iu.test(normalized) ||
    /(?:^|\/)(?:id_rsa|id_ed25519|id_ecdsa|id_dsa)(?:$|[._-])/iu.test(normalized);
}

function gitAt(repo, args, silent = true) {
  const output = execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: silent ? ["ignore", "pipe", "pipe"] : "inherit" });
  return output?.trim() ?? "";
}

export async function fetchAndRebase(repo, confirmPull) {
  let upstream = "";
  try { upstream = gitAt(repo, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]); } catch { return { upstream: null, behind: 0 }; }
  gitAt(repo, ["-c", "maintenance.auto=false", "-c", "gc.auto=0", "fetch", "--quiet"], false);
  const behind = Number(gitAt(repo, ["rev-list", "--count", `HEAD..${upstream}`]) || 0);
  if (!behind) return { upstream, behind };
  if (!await confirmPull(upstream, behind)) throw new Error("Pull declined; no files were committed or pushed.");
  try { gitAt(repo, ["-c", "maintenance.auto=false", "-c", "gc.auto=0", "pull", "--rebase", "--autostash"], false); }
  catch (error) {
    try { gitAt(repo, ["rebase", "--abort"]); } catch { /* no rebase remains to abort */ }
    throw new Error(`Pull/rebase stopped safely; nothing was pushed. ${error.message}`);
  }
  return { upstream, behind };
}

async function withPrompt(callback) {
  if (!process.stdin.isTTY && platform() === "win32") {
    return callback(askWindowsModal);
  }

  if (!process.stdin.isTTY) {
    throw new Error(
      "Interactive terminal input is required for github:now. Run it from a terminal that accepts input.",
    );
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });

  try {
    return await callback((query, defaultValue = "") => {
      return new Promise((resolveAnswer) => {
        rl.question(query, (answer) => resolveAnswer(answer || defaultValue));
      });
    });
  } finally {
    rl.close();
  }
}

function askWindowsModal(query, defaultValue = "") {
  const isConfirmation = /\[y\/N\]:\s*$/i.test(query);

  if (isConfirmation) {
    const script = [
      "Add-Type -AssemblyName System.Windows.Forms",
      `$result = [System.Windows.Forms.MessageBox]::Show(${quotePowerShellString(
        query.replace(/\s*\[y\/N\]:\s*$/i, ""),
      )}, 'GitHub Commit Review', 'YesNo', 'Question')`,
      "if ($result -eq 'Yes') { 'yes' } else { 'no' }",
    ].join("; ");

    return runPowerShellModal(script);
  }

  const script = [
    "Add-Type -AssemblyName Microsoft.VisualBasic",
    `[Microsoft.VisualBasic.Interaction]::InputBox(${quotePowerShellString(
      query,
    )}, 'GitHub Commit Review', ${quotePowerShellString(defaultValue)})`,
  ].join("; ");

  return runPowerShellModal(script);
}

function runPowerShellModal(script) {
  return execFileSync("powershell.exe", ["-NoProfile", "-STA", "-Command", script], {
    encoding: "utf8",
    windowsHide: false,
  }).trim();
}

function quotePowerShellString(value) {
  return `'${value.replaceAll("'", "''")}'`;
}

function renderReviewBox({ fileCount, subject, version }) {
  const rows = [
    "GitHub Commit Review",
    `Version: ${version}`,
    `Subject: ${subject}`,
    `Files: ${fileCount}`,
  ];
  const width = Math.max(...rows.map((row) => row.length)) + 4;
  const border = `+${"-".repeat(width)}+`;
  const lines = rows.map((row) => `| ${row.padEnd(width - 2)} |`);

  return ["", border, ...lines, border, ""].join("\n");
}

function isYes(value) {
  return ["y", "yes"].includes(value.trim().toLowerCase());
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  let changelogEntry = readLatestVersionedChangelogEntry(ROOT);
  let defaultMessage = formatChangelogCommitSubject(changelogEntry);
  const entries = readGitStatus();
  const files = entries.flatMap((entry) => entry.paths.map((file) => `${entry.status} ${file}`));

  console.log(`\n  Changelog version: ${changelogEntry.version}`);
  console.log(`  Commit subject:    ${defaultMessage}`);
  console.log(`  Uncommitted:       ${files.length} files\n`);

  if (files.length > 0) {
    files.forEach((file) => console.log(`    ${file}`));
    console.log("");
  }

  if (dryRun) {
    console.log(
      renderReviewBox({
        fileCount: files.length,
        subject: defaultMessage,
        version: changelogEntry.version,
      }),
    );
    console.log("  Dry run only. No pull, commit, or push was performed.\n");
    return;
  }

  const message = YES ? defaultMessage : await withPrompt(async (ask) => {
    console.log(
      renderReviewBox({
        fileCount: files.length,
        subject: defaultMessage,
        version: changelogEntry.version,
      }),
    );

    const shouldBump = await ask("  Bump next version before commit? [y/N]: ");

    if (isYes(shouldBump)) {
      const titleAnswer = await ask("  Version title [version update]: ", "version update");
      const title = titleAnswer.trim() || "version update";
      const bump = bumpNextVersion(ROOT, title);

      changelogEntry = readLatestVersionedChangelogEntry(ROOT);
      defaultMessage = formatChangelogCommitSubject(changelogEntry);

      console.log(`\n  Bumped ${bump.currentVersion} -> ${bump.nextVersion}`);
      console.log(`  Commit subject: ${defaultMessage}\n`);
    }

    const answer = await ask(`  Commit message [${defaultMessage}]: `, defaultMessage);
    const subject = answer.trim() || defaultMessage;
    if (subject !== defaultMessage) throw new Error(`Commit subject must match the newest changelog entry: ${defaultMessage}`);
    const confirm = await ask("  Continue with pull, commit, and push? [y/N]: ");

    if (!isYes(confirm)) {
      throw new Error("Cancelled.");
    }

    return subject;
  });

  const hasRemote = runGitQuiet(["remote"]).length > 0;
  if (hasRemote) await checkAndPull();
  const selected = validateAndSelect(readGitStatus());
  const versionCheck = checkVersions(ROOT);
  if (versionCheck.failures.length) throw new Error(`Release check failed after fetch/rebase:\n${versionCheck.failures.join("\n")}`);
  const currentSubject = formatChangelogCommitSubject(readLatestVersionedChangelogEntry(ROOT));
  if (message !== currentSubject) throw new Error(`Release entry changed during pull; review the current subject: ${currentSubject}`);
  if (selected.length) {
    console.log(`  > git add -- ${selected.map((file) => JSON.stringify(file)).join(" ")}`);
    runGit(["add", "--", ...selected]);
  }

  console.log(`  > git commit -m "${message}"`);
  runGit(["commit", "-m", message]);

  if (hasRemote) {
    runGit(["push"]);
  } else console.log("  No GitHub address; commit created without push.");

  console.log(`\n  Done - ${message}\n`);
}

async function checkAndPull() {
  console.log("\n  > git fetch");
  const result = await fetchAndRebase(ROOT, async (upstream, behind) => {
    console.log(`  Branch is behind ${upstream} by ${behind} commit(s).`);
    if (YES) return true;
    return withPrompt(async (ask) => isYes(await ask("  GitHub is newer. Pull with rebase and autostash? [y/N]: ")));
  });
  if (!result.upstream) {
    console.log("\n  No upstream branch found. Skipping pull.\n");
    return;
  }
  if (!result.behind) {
    console.log("  Already up to date.\n");
    return;
  }
  console.log("  > git pull --rebase --autostash");
  console.log("");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`\n  Error: ${error.message}\n`);
    process.exit(1);
  });
}
