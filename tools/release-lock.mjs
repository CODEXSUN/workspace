import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

function commonGitDirectory(repo) {
  try {
    const value = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
      cwd: repo,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return resolve(repo, value);
  } catch {
    return resolve(repo);
  }
}

/** Serialize every release metadata writer for one repository, including linked worktrees. */
export function acquireReleaseLock(repoPath, operation = "release update") {
  const repo = resolve(repoPath);
  const lockPath = join(commonGitDirectory(repo), ".codexsun-release.lock");
  const token = randomUUID();
  try {
    mkdirSync(lockPath);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "EEXIST") {
      let owner = "another release update";
      try {
        const data = JSON.parse(readFileSync(join(lockPath, "owner.json"), "utf8"));
        owner = `${data.operation ?? "release update"} (pid ${data.pid ?? "unknown"})`;
      } catch {
        /* A lock without readable metadata stays protected. */
      }
      throw new Error(`Release update is locked by ${owner}; inspect ${lockPath} before retrying.`);
    }
    throw error;
  }
  writeFileSync(
    join(lockPath, "owner.json"),
    JSON.stringify({ token, pid: process.pid, operation, startedAt: new Date().toISOString() }),
    "utf8",
  );
  let released = false;
  return () => {
    if (released) return;
    released = true;
    try {
      const data = JSON.parse(readFileSync(join(lockPath, "owner.json"), "utf8"));
      if (data.token === token) rmSync(lockPath, { recursive: true, force: true });
    } catch {
      /* Do not remove a lock whose ownership cannot be proved. */
    }
  };
}
