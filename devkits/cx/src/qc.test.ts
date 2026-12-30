import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { checkFormKeyboard, parseQcEnv, readLivePorts, requireTestDatabase, validateQcTarget } from "./qc.ts";

test("QC target accepts only explicit loopback test origins outside live ports", () => {
  assert.equal(validateQcTarget("http://127.0.0.1:5191", new Set([5091])).port, "5191");
  assert.throws(() => validateQcTarget("http://localhost:5191", new Set()), /127\.0\.0\.1/u);
  assert.throws(() => validateQcTarget("https://127.0.0.1:5191", new Set()), /127\.0\.0\.1/u);
  assert.throws(() => validateQcTarget("http://127.0.0.1:5091", new Set([5091])), /live app port/u);
  assert.throws(() => validateQcTarget("http://127.0.0.1:5191/app", new Set()), /explicit port/u);
});

test("QC reads only local port numbers from the app registry", () => {
  const root = mkdtempSync(join(tmpdir(), "cx-qc-ports-"));
  try {
    const path = join(root, "apps.json");
    writeFileSync(path, JSON.stringify([{ port: 5091 }, { port: 5053, entrance: { port: 5099 } }]));
    assert.deepEqual([...readLivePorts(path)].sort((a, b) => a - b), [5053, 5091, 5099]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("QC requires a test database and parses private test logins without output", () => {
  const env = parseQcEnv('DB_NAME="core_qc_test"\r\nUSER_EMAIL=user@example.test\r\nUSER_PASSWORD="literal#test"\r\nADMIN_EMAIL=admin@example.test\r\nADMIN_PASSWORD=adminpass\r\n');
  assert.equal(requireTestDatabase(env.get("DB_NAME") ?? ""), "core_qc_test");
  assert.equal(env.get("USER_PASSWORD"), "literal#test");
  assert.equal(env.get("ADMIN_EMAIL"), "admin@example.test");
  assert.equal(env.get("ADMIN_PASSWORD"), "adminpass");
  assert.throws(() => requireTestDatabase("core_base_dev"), /end in _test/u);
});

test("QC03 fails a made-up form when Enter skips a control", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<form data-cx="upsert-form">
      <label>First <input name="first" autofocus onkeydown="if(event.key==='Enter'){event.preventDefault();document.querySelector('[type=submit]').focus()}"></label>
      <label>Middle <input name="middle"></label>
      <button type="submit">Save</button>
    </form>`);
    const result = await checkFormKeyboard(page);
    assert.equal(result.pass, false);
    assert.match(result.proof, /Enter on First stopped at Save; expected Middle/u);
  } finally { await browser.close(); }
});
