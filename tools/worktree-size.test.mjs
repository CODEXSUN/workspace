import assert from "node:assert/strict";
import test from "node:test";
import { folderSize } from "./worktree-size.mjs";

test("folder size scan stops at its deadline and reports a partial total", () => {
  let time = 0;
  const dirent = name => ({ name, isDirectory: () => false, isSymbolicLink: () => false });
  const result = folderSize("C:/fixture", new Set(), 60, {
    now: () => { time += 25; return time; },
    readDir: () => [dirent("one"), dirent("two"), dirent("three")],
    stat: () => ({ size: 10n, ino: 1n, dev: 1n }),
  });
  assert.deepEqual(result, { logical: 10, unique: 10, partial: true });
  assert.ok(time <= 75, `scan made only one bounded check past deadline (time=${time})`);
});
