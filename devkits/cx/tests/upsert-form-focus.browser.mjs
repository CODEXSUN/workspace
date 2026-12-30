import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

const workspace = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const uiPackage = resolve(workspace, "packages/ui");
const port = Number(process.env.CX_FOCUS_BROWSER_PORT || 5199);
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, [resolve(uiPackage, "node_modules/vite/bin/vite.js"), "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: uiPackage,
  stdio: "ignore",
});
let browser;

try {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`Vite exited with code ${server.exitCode}.`);
    try {
      if ((await fetch(`${origin}/tests/focus-browser/index.html`)).ok) break;
    } catch {
      await delay(250);
    }
    if (attempt === 79) throw new Error(`Vite did not start at ${origin}.`);
  }

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.goto(`${origin}/tests/focus-browser/index.html`);
  await page.locator('[data-cx="upsert-form"]').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("name")), "visible-next");
  await page.getByRole("button", { name: "Test inert ancestor" }).click();
  await page.locator('[data-cx="upsert-form"]').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("name")), "visible-next");
  console.log("Upsert focus browser proof passed: CSS-hidden and inert first fields were skipped.");
} finally {
  await browser?.close();
  if (server.exitCode === null) {
    server.kill();
    await new Promise((resolveExit) => server.once("exit", resolveExit));
  }
}
