import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const tool = fileURLToPath(new URL("./worktree.mjs", import.meta.url));
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();
const run = (root, ...args) => {
  const result = spawnSync(process.execPath, [tool, ...args, "--root", root], { encoding: "utf8" });
  return { ...result, stdout: result.stdout + result.stderr };
};

test("clean and remove take only finished worktrees", (t) => {
  const root = mkdtempSync(join(tmpdir(), "wt-clean-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ui = join(root, "packages/ui"), at = (name) => join(root, "worktree", name, "packages/ui");
  mkdirSync(ui, { recursive: true });
  git(ui, "init", "-q", "-b", "main");
  writeFileSync(join(ui, ".gitignore"), "dist\n.env\n");
  git(ui, "add", ".");
  git(ui, "commit", "-qm", "first");
  for (const name of ["done", "unsaved", "ahead", "dump", "fresh", "running"]) git(ui, "worktree", "add", "-q", at(name), "-b", `worktree/${name}`);
  writeFileSync(join(at("unsaved"), "note.txt"), "my work");
  writeFileSync(join(at("ahead"), "a.txt"), "a");
  git(at("ahead"), "add", ".");
  git(at("ahead"), "commit", "-qm", "not merged");
  mkdirSync(join(at("dump"), "dist"));
  writeFileSync(join(at("dump"), "dist/data.sql"), "x");
  writeFileSync(join(at("running"), ".env"), "PORT=5100\n");
  const old = new Date(Date.now() - 5 * 3600e3);
  for (const name of ["done", "unsaved", "ahead", "dump", "running"]) utimesSync(join(git(at(name), "rev-parse", "--absolute-git-dir"), "logs/HEAD"), old, old);

  const beforePaths = readdirSync(join(root, "worktree")).sort();
  const beforeRegistrations = git(ui, "worktree", "list", "--porcelain");
  const plan = run(root, "clean").stdout;
  assert.deepEqual(readdirSync(join(root, "worktree")).sort(), beforePaths, "preview leaves worktree paths unchanged");
  assert.equal(git(ui, "worktree", "list", "--porcelain"), beforeRegistrations, "preview leaves Git registrations unchanged");
  assert.match(plan, /free +done/);
  assert.match(plan, /stays +unsaved \[unsaved work\]: .*1 unsaved/);
  assert.match(plan, /stays +ahead \[unmerged work\]: .*1 commits not in main/);
  assert.match(plan, /stays +dump \[private files\]: private or backup/);
  assert.match(plan, /stays +fresh \[unclear\]: used in the last 3 hours/);
  assert.match(plan, /stays +running \[unclear\]: .*running page port 5100 is protected/);
  assert.match(plan, /Categories: merged and clean 1/);
  assert.match(plan, /unsaved work 1/);
  assert.match(plan, /private files 1/);
  assert.match(plan, /unmerged work 1/);
  assert.match(plan, /unclear 2/);
  const inventory = run(root, "list").stdout;
  assert.match(inventory, /done: merged and clean/);
  assert.match(inventory, /running: unclear/);
  assert.match(inventory, /Folders: 6\./);
  assert.match(inventory, /Disk estimate: .*unique file data/);
  const diagnosis = run(root, "doctor", "running").stdout;
  assert.match(diagnosis, /running-page port 5100/);
  assert.match(diagnosis, /packages are not linked/);
  assert.match(run(root, "doctor", "fresh").stdout, /used in the last 3 hours/);
  assert.ok(existsSync(at("done")), "without --yes nothing goes");
  for (const name of ["unsaved", "ahead", "dump"]) assert.equal(run(root, "remove", name).status, 1);

  assert.equal(run(root, "clean", "--yes").status, 0);
  assert.equal(existsSync(at("done")), false);
  for (const name of ["unsaved", "ahead", "dump", "fresh", "running"]) assert.ok(existsSync(at(name)), name);
});
