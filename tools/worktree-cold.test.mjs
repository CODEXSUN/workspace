import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const tool = fileURLToPath(new URL("./worktree.mjs", import.meta.url));
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=fixture", "-c", "user.email=fixture@example.test", ...args], { cwd, stdio: "ignore" });

function repository(path, name, files = {}) {
  mkdirSync(path, { recursive: true });
  git(path, "init", "-q", "-b", "main");
  writeFileSync(join(path, "package.json"), JSON.stringify({ name, version: "1.0.0", private: true }));
  writeFileSync(join(path, ".env.example"), "DB_HOST=127.0.0.1\nDB_PORT=3306\nDB_USER=fixture\nDB_PASSWORD=\nDB_NAME=fixture_dev\nPORT=5050\n");
  for (const [file, contents] of Object.entries(files)) {
    mkdirSync(join(path, file, ".."), { recursive: true });
    writeFileSync(join(path, file), contents);
  }
  git(path, "add", "package.json", ".env.example", ...Object.keys(files));
  git(path, "commit", "-qm", "fixture");
}

test("three synthetic cold worktree creates finish under one minute", t => {
  const root = mkdtempSync(join(tmpdir(), "wt-cold-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "pnpm-workspace.yaml"), "packages:\n  - packages/*\n  - cxserver\n  - devkits/*\n");
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "fixture-root", version: "1.0.0", private: true, packageManager: "pnpm@12.29.0" }));
  git(root, "init", "-q", "-b", "main");
  git(root, "add", "package.json", "pnpm-workspace.yaml");
  git(root, "commit", "-qm", "fixture-root");
  repository(join(root, "packages/ui"), "@fixture/ui");
  repository(join(root, "cxserver"), "@fixture/cxserver");
  repository(join(root, "devkits/coditz"), "@fixture/coditz");
  const shell = process.platform === "win32" ? process.env.ComSpec ?? "cmd.exe" : "pnpm";
  const lockArgs = process.platform === "win32" ? ["/d", "/s", "/c", "pnpm install --lockfile-only --ignore-scripts"] : ["install", "--lockfile-only", "--ignore-scripts"];
  execFileSync(shell, lockArgs, { cwd: root, stdio: "ignore" });
  git(root, "add", "pnpm-lock.yaml");
  git(root, "commit", "-qm", "fixture-lock");

  const elapsed = [];
  for (const name of ["cold1", "cold2", "cold3"]) {
    const start = performance.now();
    const command = process.platform === "win32" ? process.env.ComSpec ?? "cmd.exe" : "pnpm";
    const args = process.platform === "win32"
      ? ["/d", "/s", "/c", `pnpm worktree add ${name} --apps devkits/coditz --root ${root}`]
      : ["worktree", "add", name, "--apps", "devkits/coditz", "--root", root];
    const result = spawnSync(command, args, { encoding: "utf8", timeout: 60_000 });
    const seconds = (performance.now() - start) / 1000;
    elapsed.push(seconds);
    assert.equal(result.status, 0, `${name}: ${result.stdout}\n${result.stderr}`);
    assert.ok(seconds < 60, `${name} took ${seconds.toFixed(2)}s`);
  }
  console.log(`Synthetic cold create seconds: ${elapsed.map(value => value.toFixed(2)).join(", ")}`);
});
