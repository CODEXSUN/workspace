import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  allocatePort, allocatePortPair, createWorktreeEnv, databaseName, envEntries, hasFixedWebPort, planEnv, portAvailable,
  mergeLocalDatabaseAccess, safeFallbackEnv,
} from "./worktree-env.mjs";

const free = async () => true;
const dotenv = createRequire(new URL("../devkits/coditz/package.json", import.meta.url))("dotenv");

test("database names retain the dev suffix and distinguish long and normalized names", () => {
  assert.equal(databaseName("texlabs_dev", "demo"), "texlabs_wt_demo_dev");
  const names = ["a".repeat(90) + "1", "a".repeat(90) + "2", "safe-db", "safe_db"].map(n => databaseName("texlabs_dev", n));
  assert.equal(new Set(names).size, names.length);
  for (const name of names) {
    assert.match(name, /^[a-z0-9_]+_dev$/);
    assert.ok(name.length <= 64);
  }
});

test("ports skip configured and occupied ports and stay unique across apps", async () => {
  const used = new Set([20000]);
  const available = async port => port !== 20001;
  assert.equal(await allocatePort(used, available), 20002);
  const one = await planEnv("DB_NAME=one_dev\nPORT=5050\nWEB_PORT=5051\n", "one_dev", "demo", used, available);
  const two = await planEnv("DB_NAME=two_dev\nAPI_PORT=5070\n", "two_dev", "demo", used, available);
  assert.deepEqual([...one.values.values()], ["one_wt_demo_dev", 20003, 20004]);
  assert.equal(two.values.get("API_PORT"), 20005);
});

test("preserves comments, quotes, secrets and Windows line endings", async () => {
  const input = '# local\r\nexport DB_NAME = "texlabs_dev" # database\r\nPORT=\'5050\' # api\r\nORIGIN="http://localhost:5050"\r\nDB_PASSWORD="keep#5050"\r\nOTHER = unchanged\r\n';
  const result = await planEnv(input, "texlabs_dev", "demo", new Set(), free);
  assert.equal(result.text, '# Set a private BACKUP_DIR before running backups\r\n# local\r\nexport DB_NAME = "texlabs_wt_demo_dev" # database\r\nPORT=\'20000\' # api\r\nORIGIN="http://localhost:20000"\r\nDB_PASSWORD="keep#5050"\r\nOTHER = unchanged\r\nBACKUP_DIR=\r\n');
  assert.equal(envEntries(result.text).get("DB_NAME").line, 3);
  assert.equal(hasFixedWebPort('port: 5050 + 1, proxy: "http://127.0.0.1:5050"'), true);
  assert.equal(hasFixedWebPort('port: port + 1, proxy: `http://127.0.0.1:${port}`'), false);
});

test("existing files are never overwritten and files without a database still get ports", async () => {
  const dir = mkdtempSync(join(tmpdir(), "worktree-env-"));
  try {
    const source = join(dir, "source"), target = join(dir, "target");
    writeFileSync(source, "DB_NAME=one_dev\nPORT=5050\n");
    const original = "# existing\nDB_NAME=one_dev\nPORT=5050\n";
    writeFileSync(target, original);
    const result = await createWorktreeEnv(source, target, "demo", new Set(), free);
    assert.equal(result.kind, "existing");
    assert.equal(result.shared, true);
    assert.equal(result.entry.line, 2);
    assert.equal(readFileSync(target, "utf8"), original);
    const other = join(dir, "other");
    writeFileSync(source, "# no database\nPORT=5050\n");
    assert.equal((await createWorktreeEnv(source, other, "demo", new Set(), free)).kind, "created");
    assert.equal(readFileSync(other, "utf8"), "# Set a private BACKUP_DIR before running backups\n# no database\nPORT=20000\nBACKUP_DIR=\n");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("worktree env uses the example and overlays only local database access", async () => {
  const dir = mkdtempSync(join(tmpdir(), "worktree-env-safe-"));
  try {
    const example = join(dir, ".env.example"), local = join(dir, ".env"), target = join(dir, "target.env");
    writeFileSync(example, "DB_HOST=example\nDB_PORT=3306\nDB_USER=example\nDB_PASSWORD=\nDB_NAME=app_dev\nPORT=5050\nSA_PASSWORD=\nSERVICE_TOKEN=\n");
    writeFileSync(local, 'DB_HOST=127.0.0.1\nDB_PORT=3306\nDB_USER=local-user\nDB_PASSWORD="local#db"\nDB_NAME=app_dev\nSA_PASSWORD=main-secret\nSERVICE_TOKEN=main-token\n');
    const result = await createWorktreeEnv(example, target, "safe", new Set(), free, local);
    assert.equal(result.kind, "created");
    const text = readFileSync(target, "utf8");
    assert.equal(dotenv.parse(text).DB_HOST, "127.0.0.1");
    assert.equal(dotenv.parse(text).DB_USER, "local-user");
    assert.equal(dotenv.parse(text).DB_PASSWORD, "local#db");
    assert.match(text, /SA_PASSWORD=\n/);
    assert.match(text, /SERVICE_TOKEN=\n/);
    assert.doesNotMatch(text, /main-secret|main-token/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("local DB values round-trip through dotenv without changing backslashes, hashes, or quotes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "worktree-env-roundtrip-"));
  try {
    const example = join(dir, ".env.example"), local = join(dir, ".env"), target = join(dir, "target.env");
    writeFileSync(example, "DB_HOST=\nDB_PORT=3306\nDB_USER=\nDB_PASSWORD=\nDB_NAME=app_dev\n");
    const cases = [
      { source: String.raw`'C:\\db\\path#part"quoted'`, expected: String.raw`C:\\db\\path#part"quoted` },
      { source: String.raw`"it's # safe"`, expected: "it's # safe" },
      { source: '`backtick#hash\\path"quote`', expected: String.raw`backtick#hash\path"quote` },
    ];
    for (const [index, item] of cases.entries()) {
      writeFileSync(local, `DB_HOST=localhost\nDB_PORT=3306\nDB_USER=fixture\nDB_PASSWORD=${item.source}\nDB_NAME=app_dev\n`);
      assert.equal(dotenv.parse(readFileSync(local, "utf8")).DB_PASSWORD, item.expected);
      const result = await createWorktreeEnv(example, target, `roundtrip${index}`, new Set(), free, local);
      assert.equal(result.localDatabaseUnsupported, false);
      assert.equal(dotenv.parse(readFileSync(target, "utf8")).DB_PASSWORD, item.expected);
      assert.equal(dotenv.parse(safeFallbackEnv(readFileSync(local, "utf8"))).DB_PASSWORD, item.expected);
      rmSync(target);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("unsupported local DB quoting is skipped without exposing values", async () => {
  const dir = mkdtempSync(join(tmpdir(), "worktree-env-unsupported-"));
  try {
    const example = join(dir, ".env.example"), local = join(dir, ".env"), target = join(dir, "target.env");
    writeFileSync(example, "DB_HOST=\nDB_PORT=3306\nDB_USER=\nDB_PASSWORD=\nDB_NAME=app_dev\n");
    writeFileSync(local, `DB_HOST=localhost\nDB_PORT=3306\nDB_USER=fixture\nDB_PASSWORD="can't unsupported-secret \\\"quoted\\\""\nDB_NAME=app_dev\n`);
    const result = await createWorktreeEnv(example, target, "unsupported", new Set(), free, local);
    const output = readFileSync(target, "utf8");
    assert.equal(result.localDatabaseUnsupported, true);
    assert.doesNotMatch(output, /unsupported-secret/);
    assert.equal(dotenv.parse(output).DB_PASSWORD, "");
    const fallback = safeFallbackEnv(readFileSync(local, "utf8"));
    assert.equal(dotenv.parse(fallback).DB_PASSWORD, undefined);
    assert.doesNotMatch(fallback, /unsupported-secret/);

    rmSync(target);
    writeFileSync(local, "DB_HOST=localhost\nDB_PORT=3306\nDB_USER=fixture\nDB_PASSWORD=`unterminated-secret#never-copy\nDB_NAME=app_dev\n");
    const malformed = await createWorktreeEnv(example, target, "malformed", new Set(), free, local);
    const malformedOutput = readFileSync(target, "utf8");
    assert.equal(malformed.localDatabaseUnsupported, true);
    assert.doesNotMatch(malformedOutput, /unterminated-secret|never-copy/);
    assert.equal(dotenv.parse(malformedOutput).DB_PASSWORD, "");
    const malformedFallback = safeFallbackEnv(readFileSync(local, "utf8"));
    assert.equal(dotenv.parse(malformedFallback).DB_PASSWORD, undefined);
    assert.doesNotMatch(malformedFallback, /unterminated-secret|never-copy/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("remote database credentials stay out of worktree env and are identified without printing values", async () => {
  const dir = mkdtempSync(join(tmpdir(), "worktree-env-remote-"));
  try {
    const example = join(dir, ".env.example"), local = join(dir, ".env"), target = join(dir, "target.env");
    const blank = "DB_HOST=\nDB_PORT=3306\nDB_USER=\nDB_PASSWORD=\nDB_NAME=app_dev\nPORT=5050\n";
    writeFileSync(example, blank);
    writeFileSync(local, "DB_HOST=db.example.test\nDB_PORT=3307\nDB_USER=remote-user\nDB_PASSWORD=remote-password-must-not-copy\nDB_NAME=app_dev\nPORT=5050\n");
    const result = await createWorktreeEnv(example, target, "remote", new Set(), free, local);
    const text = readFileSync(target, "utf8");
    assert.equal(result.remoteDatabaseSkipped, true);
    assert.match(text, /DB_HOST=\n/);
    assert.match(text, /DB_PORT=3306\n/);
    assert.match(text, /DB_USER=\n/);
    assert.doesNotMatch(text, /remote-user|remote-password-must-not-copy|db\.example\.test/);
    assert.match(text, /DB_NAME=(?:"app_wt_remote_dev"|app_wt_remote_dev)/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("repos without an example retain only safe local settings", () => {
  const text = safeFallbackEnv("DB_HOST=localhost\nDB_USER=dev\nDB_PASSWORD=pw\nDB_NAME=app_dev\nAPI_PORT=5000\nJWT_SECRET=main-secret\nSERVICE_TOKEN=main-token\nADMIN_PASSWORD=main-admin\n");
  assert.equal(dotenv.parse(text).DB_PASSWORD, "pw");
  assert.match(text, /API_PORT="5000"/);
  assert.doesNotMatch(text, /main-secret|main-token|main-admin/);
  const remote = safeFallbackEnv("DB_HOST=db.example.test\nDB_USER=remote-user\nDB_PASSWORD=remote-password\nDB_NAME=app_dev\nAPI_PORT=5000\n");
  assert.doesNotMatch(remote, /db\.example\.test|remote-user|remote-password/);
  assert.match(remote, /DB_NAME="app_dev"/);
});

test("detects a port held by a running server", async () => {
  for (const host of ["127.0.0.1", "0.0.0.0", "::1", "::"]) {
    const server = createServer();
    try { await new Promise((resolve, reject) => { server.once("error", reject); server.listen({ port: 0, host, ipv6Only: host.includes(":") }, resolve); }); }
    catch (error) { if (host.includes(":") && ["EAFNOSUPPORT", "EADDRNOTAVAIL", "EPROTONOSUPPORT", "ENODEV"].includes(error.code)) continue; throw error; }
    try { assert.equal(await portAvailable(server.address().port), false, host); }
    finally { await new Promise(resolve => server.close(resolve)); }
  }
});

test("detects a server that listens on all addresses without a host", async () => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, resolve));
  try { assert.equal(await portAvailable(server.address().port), false); }
  finally { await new Promise(resolve => server.close(resolve)); }
});

test("allocates and reserves both adjacent ports", async () => {
  const used = new Set([20000]);
  assert.equal(await allocatePortPair(used, async port => port !== 20002), 20003);
  assert.ok(used.has(20003) && used.has(20004));
  const plan = await planEnv("BACKUP_DIR=C:/real/backups\nPORT=5050\n", "app_dev", "demo", new Set(), free);
  assert.equal(envEntries(plan.text).get("BACKUP_DIR").value, "");
  assert.equal(plan.values.get("PORT"), 20000);
});
