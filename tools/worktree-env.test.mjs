import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  allocatePort, allocatePortPair, createWorktreeEnv, databaseName, envEntries, hasFixedWebPort, planEnv, portAvailable,
} from "./worktree-env.mjs";

const free = async () => true;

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
