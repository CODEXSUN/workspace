import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const tool = fileURLToPath(new URL("./worktree.mjs", import.meta.url));
const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd,
    encoding: "utf8",
  }).trim();
const save = (cwd, file, text) => {
  writeFileSync(join(cwd, file), text);
  git(cwd, "add", ".");
  git(cwd, "commit", "-qm", text);
};
const run = (root, ...args) =>
  spawnSync(process.execPath, [tool, ...args, "--root", root], { encoding: "utf8" });

test("sync updates old shared code and never touches own work", (t) => {
  const root = mkdtempSync(join(tmpdir(), "wt-sync-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ui = join(root, "packages/ui"),
    copy = join(root, "worktree/a/packages/ui");
  mkdirSync(join(ui, "assist"), { recursive: true });
  git(ui, "init", "-q", "-b", "main");
  writeFileSync(join(ui, "assist/props.json"), "{}");
  save(ui, "width.txt", "old");
  git(ui, "worktree", "add", "-q", copy, "-b", "worktree/a");
  save(ui, "width.txt", "new");
  writeFileSync(join(copy, "assist/props.json"), "generated");

  assert.match(run(root, "list").stdout, /packages\/ui.*OLD: 1 behind main/);
  assert.equal(run(root, "sync", "a").status, 0);
  assert.equal(readFileSync(join(copy, "width.txt"), "utf8"), "new");
  assert.doesNotMatch(run(root, "list").stdout, /OLD/);

  save(ui, "width.txt", "newer");
  writeFileSync(join(copy, "width.txt"), "my work");
  const refused = run(root, "sync", "a");
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /NOT updated \(unsaved: width.txt\)/);
  assert.equal(readFileSync(join(copy, "width.txt"), "utf8"), "my work");
});
