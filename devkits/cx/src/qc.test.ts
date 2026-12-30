import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { checkFormKeyboard, installQcOriginGuard, isOffOriginRedirect, parseQcEnv, qc02FramesPass, qc05RoundTripResult, qc11Result, qcCoverageResult, qcExitCode, readLivePorts, redactQcText, requireTestDatabase, selectQcChecks, validateQcTarget, waitForQcEntryState } from "./qc.ts";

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
  assert.match(qc11Result(0, 1, ["user: sign-in did not reach overview"]).proof, /sign-in did not reach overview/u);
});

test("QC selected Fail results produce a nonzero CLI exit code", () => {
  assert.equal(qcExitCode([{ id: "QC11", status: "Fail", proof: "not reached" }]), 1);
  assert.equal(qcExitCode([{ id: "QC11", status: "Not needed", proof: "not configured" }]), 0);
});

test("QC waits for the login marker after app hydration", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent("<main></main>");
    await assert.rejects(waitForQcEntryState(page, 100), /Timeout 100ms exceeded/u);
    const state = waitForQcEntryState(page, 1_000);
    await page.waitForTimeout(25);
    await page.locator("main").evaluate((element) => element.insertAdjacentHTML("beforeend", '<div data-cx="login-page">Sign in</div>'));
    assert.equal(await state, "login");
  } finally { await browser.close(); }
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

test("QC05 cannot pass from lookup selection without a saved edit/reopen round-trip", () => {
  assert.equal(qc05RoundTripResult("City", true, false, false).status, "Fail");
  assert.equal(qc05RoundTripResult("City", true, true, false).status, "Fail");
  assert.equal(qc05RoundTripResult("City", true, true, true).status, "Pass");
});

test("QC redacts secret markers from Playwright errors before reporting", () => {
  const marker = "synthetic-password-marker-91a2";
  const safe = redactQcText(`locator.fill failed while using ${marker}`, [marker]);
  assert.equal(safe.includes(marker), false);
  assert.match(safe, /\[redacted\]/u);
});

test("QC origin guard aborts off-origin navigation and 307/308 credential resends", async () => {
  const browser = await chromium.launch({ headless: true });
  const origin = "http://127.0.0.1:61987";
  const blocked: string[] = [];
  try {
    const context = await browser.newContext();
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.fallback();
      if (url.pathname === "/login") {
        await route.fulfill({ status: 200, contentType: "text/html", body: "<title>synthetic test</title>" });
      } else await route.fulfill({ status: 204, body: "" });
    });
    await installQcOriginGuard(context, origin, blocked, async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/redirect-307" || url.pathname === "/redirect-308") {
        assert.equal(route.request().method(), "POST");
        assert.match(route.request().postData() ?? "", /synthetic-payload-marker/u);
        return { status: Number(url.pathname.slice(-3)), location: "https://off-origin.invalid/collect" };
      }
      return { status: 200 };
    });
    const page = await context.newPage();
    await page.goto(`${origin}/login`);
    const stopped = await page.evaluate(async () => {
      const results: boolean[] = [];
      for (const code of ["307", "308"]) {
        try {
          await fetch(`/redirect-${code}`, { method: "POST", body: "synthetic-payload-marker" });
          results.push(false);
        } catch { results.push(true); }
      }
      try { await fetch("https://off-origin.invalid/direct"); results.push(false); }
      catch { results.push(true); }
      return results;
    });
    assert.deepEqual(stopped, [true, true, true]);
    assert.equal(blocked.filter((item) => item.includes("off-origin.invalid")).length, 3);
    await context.close();
  } finally { await browser.close(); }
});

test("QC origin guard identifies cross-origin 307/308 response locations", () => {
  assert.equal(isOffOriginRedirect("http://127.0.0.1:61987", "http://127.0.0.1:61987/login", 307, "https://off-origin.invalid/collect"), true);
  assert.equal(isOffOriginRedirect("http://127.0.0.1:61987", "http://127.0.0.1:61987/login", 308, "https://off-origin.invalid/collect"), true);
  assert.equal(isOffOriginRedirect("http://127.0.0.1:61987", "http://127.0.0.1:61987/login", 307, "/continue"), false);
});
