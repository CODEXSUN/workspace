import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

const port = Number(process.env.CX_BROWSER_PORT || 5198);
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, [resolve(process.cwd(), "node_modules/vite/bin/vite.js"), "--config", "web/vite.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: process.cwd(),
  stdio: "ignore",
});
let browser;

async function waitForServer() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`Vite exited with code ${server.exitCode}.`);
    try {
      const response = await fetch(origin);
      if (response.ok) return;
    } catch {
      await delay(250);
    }
  }
  throw new Error(`Vite did not start at ${origin}.`);
}

try {
  await waitForServer();
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  let activeUser = null;
  page.on("dialog", (dialog) => void dialog.dismiss());
  await page.route("**/api/auth/me", async (route) => {
    if (activeUser) await delay(350);
    if (activeUser) await route.fulfill({ status: 200, json: activeUser });
    else await route.fulfill({ status: 401, json: { title: "Signed out" } });
  });
  await page.route("**/api/auth/login", async (route) => {
    const body = route.request().postDataJSON();
    const role = body.email.startsWith("admin") ? "admin" : body.email.startsWith("sa") ? "sa" : "user";
    activeUser = { id: body.email, name: role === "user" ? "Test User" : `Test ${role}`, email: body.email, role, permissions: [] };
    await route.fulfill({ status: 200, json: activeUser });
  });
  await page.route("**/api/auth/logout", async (route) => {
    activeUser = null;
    await route.fulfill({ status: 200, json: { ok: true } });
  });

  await page.goto(`${origin}/app?keep=one`);
  await page.locator('[data-cx="login-page"]').waitFor();
  assert.match(page.url(), /\/login\?returnTo=/u);
  assert.equal(await page.evaluate(() => document.activeElement?.id), "login-email");
  await page.getByLabel("Email").fill("user@example.test");
  await page.getByLabel("Password").fill("pass");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.locator('[data-cx="overview-top"]').waitFor();
  assert.equal(new URL(page.url()).pathname, "/app");
  assert.equal(new URL(page.url()).searchParams.get("keep"), "one");

  await page.getByRole("button", { name: "User menu for Test User" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.locator('[data-cx="login-page"]').waitFor();
  assert.equal(new URL(page.url()).pathname, "/login");
  await page.getByLabel("Email").fill("admin@example.test");
  await page.getByLabel("Password").fill("pass");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.locator('[data-cx="overview-top"]').waitFor();
  assert.equal(new URL(page.url()).pathname, "/admin");

  await page.goto(`${origin}/app?tab=one`);
  assert.equal(new URL(page.url()).searchParams.get("tab"), "one");
  await page.goto(`${origin}/app/widgets?tab=core&search=Widget&sort=name:desc&page=2&perPage=10&filter.status=draft`);
  await page.locator('[data-cx="list-page"]').waitFor();
  const listAddress = new URL(page.url());
  assert.equal(listAddress.pathname, "/app/widgets");
  assert.equal(listAddress.searchParams.get("tab"), "core");
  assert.equal(listAddress.searchParams.get("search"), "Widget");
  assert.equal(listAddress.searchParams.get("sort"), "name:desc");
  assert.equal(listAddress.searchParams.get("page"), "2");
  assert.equal(listAddress.searchParams.get("filter.status"), "draft");
  await page.goto(`${origin}/app/widgets/new`);
  await page.locator('[data-cx="upsert-form"]').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("name")), "name");
  await page.goBack();
  await page.locator('[data-cx="list-page"]').waitFor();
  await page.goBack();
  await page.locator('[data-cx="overview-top"]').waitFor();
  assert.equal(new URL(page.url()).pathname, "/app");
  assert.equal(new URL(page.url()).searchParams.get("tab"), "one");
  await page.goto(`${origin}/admin?tab=two`);
  assert.equal(new URL(page.url()).searchParams.get("tab"), "two");

  await page.addInitScript(() => {
    const frames = [];
    const started = performance.now();
    const capture = () => {
      const shell = document.querySelector('[data-cx="main-layout"]');
      frames.push({
        login: Boolean(document.querySelector('[data-cx="login-page"]')),
        emptyShell: Boolean(shell && !document.querySelector('[data-cx="overview-top"]')),
      });
      if (performance.now() - started < 1600) requestAnimationFrame(capture);
      else sessionStorage.setItem("cx-navigation-frames", JSON.stringify(frames));
    };
    requestAnimationFrame(capture);
  });
  await page.reload();
  await page.locator('[data-cx="overview-top"]').waitFor();
  await page.waitForTimeout(1700);
  const frames = await page.evaluate(() => JSON.parse(sessionStorage.getItem("cx-navigation-frames") || "[]"));
  assert.ok(frames.length > 3, "F5 frame samples were recorded");
  assert.ok(frames.every((frame) => !frame.login && !frame.emptyShell), "F5 did not show a login or empty shell frame");
  console.log(`Navigation browser proof passed at ${origin}; captured ${frames.length} F5 frames.`);
} finally {
  await browser?.close();
  if (process.platform === "win32" && server.pid) {
    await new Promise((done) => {
      const killer = spawn("taskkill.exe", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore" });
      killer.on("exit", done);
      killer.on("error", done);
    });
  } else {
    server.kill();
  }
}
