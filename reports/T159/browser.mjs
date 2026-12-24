import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
// Run from the repository root with UIUX running on port 5197.
const require = createRequire(new URL("../../devkits/uiux/package.json", import.meta.url));
const { chromium } = require("playwright");
const browser = await chromium.launch({ channel: "chrome", headless: true });
await mkdir("reports/T159", { recursive: true });
for (const width of [1280, 375]) {
  for (const theme of ["light", "dark"]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: theme });
    await page.goto("http://127.0.0.1:5197/blocks/forms/request-tabs");
    await page.getByRole("tab", { name: "Buyer", exact: true }).click();
    await page.locator("#request-tabs-buyer-input").fill("Alice");
    await page.getByRole("tab", { name: "Request", exact: true }).click();
    await page.getByRole("tab", { name: "Buyer", exact: true }).click();
    assert.equal(await page.locator("#request-tabs-buyer-input").inputValue(), "Alice");
    await page.getByRole("button", { name: "Save request" }).click();
    await page.getByRole("tab", { name: /Samples/ }).waitFor();
    assert.equal(await page.getByRole("tab", { name: /Samples/ }).getAttribute("aria-selected"), "true");
    assert.equal(await page.getByRole("tab", { name: /Sample A/ }).getAttribute("aria-selected"), "true");
    await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), theme === "dark");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("tab", { name: "Sample C" }).waitFor();
    await page.getByRole("button", { name: "Remove Sample C" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
    await page.getByRole("tab", { name: "Sample C" }).waitFor({ state: "hidden" });
    await page.getByRole("tab", { name: /Sample A/ }).click();
    await page.waitForTimeout(350);
    await page.screenshot({ path: `reports/T159/${width}-${theme}.png` });
    console.log(width, theme, "switch, validation, add/remove passed");
    await page.close();
  }
}
await browser.close();
