import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const tool = fileURLToPath(new URL("./worktree.mjs", import.meta.url));
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();
const run = (root, ...args) => spawnSync(process.execPath, [tool, ...args, "--root", root], { encoding: "utf8" });

test("clean and remove take only finished worktrees", (t) => {
  const root = mkdtempSync(join(tmpdir(), "wt-clean-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ui = join(root, "packages/ui"), at = (name) => join(root, "worktree", name, "packages/ui");
  mkdirSync(ui, { recursive: true });
  git(ui, "init", "-q", "-b", "main");
  writeFileSync(join(ui, ".gitignore"), "dist\n");
  git(ui, "add", ".");
  git(ui, "commit", "-qm", "first");
  for (const name of ["done", "unsaved", "ahead", "dump", "fresh"]) git(ui, "worktree", "add", "-q", at(name), "-b", name);
  writeFileSync(join(at("unsaved"), "note.txt"), "my work");
  writeFileSync(join(at("ahead"), "a.txt"), "a");
  git(at("ahead"), "add", ".");
  git(at("ahead"), "commit", "-qm", "not merged");
  mkdirSync(join(at("dump"), "dist"));
  writeFileSync(join(at("dump"), "dist/data.sql"), "x");
  const old = new Date(Date.now() - 5 * 3600e3);
  for (const name of ["done", "unsaved", "ahead", "dump"]) utimesSync(join(git(at(name), "rev-parse", "--absolute-git-dir"), "logs/HEAD"), old, old);

  const plan = run(root, "clean").stdout;
  assert.match(plan, /free +done/);
  assert.match(plan, /stays +unsaved: .*1 unsaved/);
  assert.match(plan, /stays +ahead: .*1 commits not in main/);
  assert.match(plan, /stays +dump: private or backup/);
  assert.match(plan, /stays +fresh: used in the last 3 hours/);
  assert.ok(existsSync(at("done")), "without --yes nothing goes");
  for (const name of ["unsaved", "ahead", "dump"]) assert.equal(run(root, "remove", name).status, 1);

  assert.equal(run(root, "clean", "--yes").status, 0);
  assert.equal(existsSync(at("done")), false);
  for (const name of ["unsaved", "ahead", "dump", "fresh"]) assert.ok(existsSync(at(name)), name);
});
