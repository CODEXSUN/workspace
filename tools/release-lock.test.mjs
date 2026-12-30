import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { acquireReleaseLock } from "./release-lock.mjs";

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "ignore" });

test("release lock serializes writers across linked worktrees", (t) => {
  const root = mkdtempSync(join(tmpdir(), "release-lock-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const main = join(root, "main"),
    task = join(root, "task");
  mkdirSync(main);
  writeFileSync(join(main, "package.json"), "{}\n");
  git(main, "init", "-q", "-b", "main");
  git(main, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "add", ".");
  git(
    main,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-qm",
    "fixture",
  );
  git(main, "worktree", "add", "-q", task, "-b", "worktree/task");

  const unlock = acquireReleaseLock(main, "first writer");
  assert.throws(() => acquireReleaseLock(task, "second writer"), /first writer/u);
  unlock();
  const second = acquireReleaseLock(task, "second writer");
  second();
});
