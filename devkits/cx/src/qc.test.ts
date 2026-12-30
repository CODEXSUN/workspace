import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { checkFormKeyboard, parseQcEnv, qc02FramesPass, qc11Result, qcCoverageResult, readLivePorts, redactQcText, requireTestDatabase, selectQcChecks, validateQcTarget } from "./qc.ts";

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

test("QC03 passes a made-up form whose Enter order reaches Save", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<form data-cx="upsert-form">
      <label>First <input name="first" autofocus onkeydown="if(event.key==='Enter'){event.preventDefault();document.querySelector('[name=middle]').focus()}"></label>
      <label>Middle <input name="middle" onkeydown="if(event.key==='Enter'){event.preventDefault();document.querySelector('[type=submit]').focus()}"></label>
      <button type="submit">Save</button>
    </form>`);
    const result = await checkFormKeyboard(page);
    assert.equal(result.pass, true);
  } finally { await browser.close(); }
});

test("QC11 fails when required configured pages were not visited", () => {
  assert.deepEqual(qc11Result(0, 1, []), {
    id: "QC11",
    status: "Fail",
    proof: "only 0/1 configured page(s) were visited; browser health coverage is incomplete.",
  });
  assert.equal(qc11Result(1, 2, []).status, "Fail");
});

test("QC checks fail when auth or navigation prevented required coverage", () => {
  for (const id of ["QC01", "QC02", "QC09", "QC10"] as const) {
    const check = qcCoverageResult(id, 0, id === "QC02" ? 10 : 2, [], "synthetic proof");
    assert.equal(check.status, "Fail", `${id} must fail without its required execution`);
  }
});

test("QC02 rejects blank frames and login flashes but permits a visible loader", () => {
  assert.equal(qc02FramesPass([{ login: false, ready: false, loader: false }]), false);
  assert.equal(qc02FramesPass([{ login: false, ready: false, loader: false }, { login: false, ready: true, loader: false }]), false);
  assert.equal(qc02FramesPass([{ login: true, ready: false, loader: false }]), false);
  assert.equal(qc02FramesPass([{ login: false, ready: false, loader: true }, { login: false, ready: true, loader: false }]), true);
});

test("QC only selection and Not needed skip unrelated checks and writes", () => {
  assert.deepEqual(selectQcChecks("QC05").runnable, ["QC05"]);
  assert.deepEqual(selectQcChecks("QC06").runnable, ["QC06"]);
  assert.deepEqual(selectQcChecks("QC04", { QC04: "No form writes for this app." }).runnable, []);
});

test("QC redacts secret markers from Playwright errors before reporting", () => {
  const marker = "synthetic-password-marker-91a2";
  const safe = redactQcText(`locator.fill failed while using ${marker}`, [marker]);
  assert.equal(safe.includes(marker), false);
  assert.match(safe, /\[redacted\]/u);
});
