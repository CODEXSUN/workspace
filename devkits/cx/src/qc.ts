import { chromium, type Page } from "playwright";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const CHECKS = ["QC01", "QC02", "QC03", "QC04", "QC05", "QC06", "QC09", "QC10", "QC11"] as const;
type CheckId = (typeof CHECKS)[number];
type CheckStatus = "Pass" | "Fail" | "By eye" | "Not needed";
type CheckResult = { id: CheckId; status: CheckStatus; proof: string };
type QcConfig = {
  version: string;
  brand: string;
  home: { user: string; admin: string };
  pages: Array<{ path: string; role: "user" | "admin" }>;
  form?: {
    path: string;
    listPath: string;
    role: "user" | "admin";
    apiPath: string;
    fields: Array<{ name: string; value: string; type?: "text" | "select" | "date" | "lookup"; label?: string }>;
    recordTextField?: string;
    lookup?: { path: string; label: string; query: string; selected: string };
  };
  list?: { path: string; searchSelector: string; sortLabel?: string; nextLabel?: string; emptyText?: string };
  notNeeded?: Partial<Record<CheckId, string>>;
};

const assignment = /^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*(.*?)[ \t]*\r?$/gm;

export function parseQcEnv(text: string) {
  const values = new Map<string, string>();
  for (const match of text.matchAll(assignment)) {
    let raw = match[2] ?? "";
    if (["'", '"', "`"].includes(raw[0] ?? "") && raw.at(-1) === raw[0]) {
      const quote = raw[0];
      raw = raw.slice(1, -1);
      if (quote === '"') raw = raw.replace(/\\n/g, "\n").replace(/\\r/g, "\r");
    } else {
      raw = raw.replace(/[ \t]+#.*$/u, "").trim();
    }
    values.set(match[1] ?? "", raw);
  }
  return values;
}

export function validateQcTarget(raw: string, livePorts: ReadonlySet<number>) {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error("URL is invalid."); }
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.username || url.password)
    throw new Error("QC only accepts an http://127.0.0.1 test copy.");
  if (!url.port || url.pathname !== "/" || url.search || url.hash)
    throw new Error("QC requires a local origin with an explicit port and no path, query, or fragment.");
  const port = Number(url.port || "80");
  if (livePorts.has(port)) throw new Error("Target port is listed as a live app port; refusing to open it.");
  return url;
}

export function requireTestDatabase(name: string) {
  if (!/_test$/iu.test(name)) throw new Error("QC write checks require the test copy DB_NAME to end in _test.");
  return name;
}

const writableFormControls = 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]), textarea, select, [role="combobox"], [role="switch"]';

export async function checkFormKeyboard(page: Page) {
  const form = page.locator('[data-cx="upsert-form"]');
  const controls = await form.locator(writableFormControls).evaluateAll((elements) => elements.flatMap((element, index) => {
    const control = element as HTMLInputElement;
    const style = getComputedStyle(control);
    if (!control.getClientRects().length || style.visibility === "hidden" || style.display === "none" ||
      control.disabled || control.readOnly || control.getAttribute("aria-disabled") === "true" || control.getAttribute("aria-readonly") === "true") return [];
    const label = control.labels?.[0]?.innerText.trim() || control.getAttribute("aria-label") || control.getAttribute("name") || control.getAttribute("placeholder") || control.getAttribute("id") || `control ${index + 1}`;
    return [{ index, label }];
  }));
  const save = form.getByRole("button", { name: /^Save\b/iu }).first();
  if (!controls.length) return { pass: false, proof: "No visible, enabled, writable controls found in the upsert form." };
  const activeLabel = async () => form.evaluate((element) => {
    const active = document.activeElement;
    if (!active || !element.contains(active)) return "outside the form";
    const control = active as HTMLInputElement;
    return control.labels?.[0]?.innerText.trim() || control.getAttribute("aria-label") || control.getAttribute("name") || control.getAttribute("placeholder") || control.id || (active instanceof HTMLButtonElement ? active.innerText.trim() : "") || active.tagName;
  });
  const focused = await form.locator(writableFormControls).nth(controls[0]!.index).evaluate((control) => control === document.activeElement);
  if (!focused) return { pass: false, proof: `${controls[0]!.label} was not focused first (focus started on ${await activeLabel()}).` };
  for (let index = 0; index < controls.length; index++) {
    const current = controls[index]!;
    const next = controls[index + 1];
    const expected = next ? form.locator(writableFormControls).nth(next.index) : save;
    await form.locator(writableFormControls).nth(current.index).press("Enter");
    const moved = await expected.evaluate(async (element) => {
      const deadline = performance.now() + 500;
      while (performance.now() <= deadline) {
        if (element === document.activeElement) return true;
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      return element === document.activeElement;
    }).catch(() => false);
    if (!moved) {
      const actual = await activeLabel();
      return { pass: false, proof: `Enter on ${current.label} ${actual === current.label ? "stayed on" : "stopped at"} ${actual}; expected ${next?.label ?? "Save"}.` };
    }
  }
  return { pass: true, proof: `Enter advanced through ${controls.length} visible form controls in page order and reached Save.` };
}

export function readLivePorts(path = "D:\\cx-app\\apps.json") {
  if (!existsSync(path)) throw new Error("Live app port list is missing; refusing to run without it.");
  const records = JSON.parse(readFileSync(path, "utf8")) as Array<{ port?: number; entrance?: { port?: number } }>;
  return new Set(records.flatMap((record) => [record.port, record.entrance?.port]).filter((port): port is number => Number.isInteger(port)));
}

function readConfig(root: string, app: string) {
  const path = join(root, "devkits/cx/qc", `${app}.json`);
  if (!existsSync(path)) throw new Error(`No QC profile exists for ${app}.`);
  return JSON.parse(readFileSync(path, "utf8")) as QcConfig;
}

function screenshotName(path: string, width: number) {
  const slug = path.replace(/[^a-z0-9]+/giu, "-").replace(/^-|-$/gu, "") || "home";
  return `${slug}-${width}.png`;
}

function envLogin(env: Map<string, string>, role: "user" | "admin") {
  const prefix = role === "admin" ? "ADMIN" : "USER";
  const email = env.get(`${prefix}_EMAIL`);
  const password = env.get(`${prefix}_PASSWORD`);
  if (!email || !password) throw new Error(`The test copy .env is missing ${prefix}_EMAIL or ${prefix}_PASSWORD.`);
  return { email, password };
}

async function signIn(page: Page, base: URL, role: "user" | "admin", env: Map<string, string>, home: string) {
  await page.goto(new URL(home, base).toString(), { waitUntil: "domcontentloaded", timeout: 12_000 });
  if (await page.locator('[data-cx="login-page"]').count()) {
    const login = envLogin(env, role);
    await page.getByLabel("Email").fill(login.email);
    await page.getByLabel("Password").fill(login.password);
    await page.getByRole("button", { name: "Sign in" }).click();
  }
  await page.locator('[data-cx="overview-top"]').waitFor({ timeout: 12_000 });
  if (new URL(page.url()).pathname !== home) throw new Error(`${role} did not land on ${home}.`);
}

async function fillConfiguredForm(page: Page, form: NonNullable<QcConfig["form"]>, suffix: string) {
  const values = new Map<string, string>();
  for (const field of form.fields) {
    const value = field.value.replaceAll("{run}", suffix);
    const control = field.type === "lookup"
      ? page.getByRole("combobox", { name: field.label ?? field.name })
      : page.locator(`[name="${field.name}"]`).first();
    if (field.type === "select") await control.selectOption(value);
    else if (field.type === "lookup") {
      await control.click();
      await control.fill(value);
      const option = page.getByRole("option", { name: value, exact: true }).first();
      await option.waitFor({ timeout: 5_000 });
      await option.click();
    } else await control.fill(value);
    values.set(field.name, value);
  }
  return values;
}

function formControl(page: Page, field: NonNullable<QcConfig["form"]>["fields"][number]) {
  return field.type === "lookup"
    ? page.getByRole("combobox", { name: field.label ?? field.name })
    : page.locator(`[name="${field.name}"]`).first();
}

export async function runQc(root: string, app: string, rawUrl: string, only?: CheckId) {
  const config = readConfig(root, app);
  const appRoot = join(root, "apps", app);
  const envPath = join(appRoot, ".env");
  if (!existsSync(envPath)) throw new Error(`Test copy has no .env: ${appRoot}.`);
  const env = parseQcEnv(readFileSync(envPath, "utf8"));
  const dbName = requireTestDatabase(env.get("DB_NAME") ?? "");
  const base = validateQcTarget(rawUrl, readLivePorts());
  if ((env.get("HOST") ?? "127.0.0.1") !== "127.0.0.1") throw new Error("QC app .env must bind the test copy to 127.0.0.1.");
  if (Number(env.get("PORT")) !== Number(base.port)) throw new Error("QC URL port must match the test copy app .env PORT.");
  const runId = new Date().toISOString().replace(/[-:.TZ]/gu, "").slice(0, 14);
  const outputDir = join(root, ".temp/qc", app, runId);
  mkdirSync(outputDir, { recursive: true });
  const results: CheckResult[] = [];
  const screenshots: string[] = [];
  const errors: string[] = [];
  const refreshFailures: string[] = [];
  const metadataFailures: string[] = [];
  const layoutFailures: string[] = [];
  const result = (id: CheckId, status: CheckStatus, proof: string) => results.push({ id, status, proof });
  const capture = async (page: Page, path: string, width = 1440) => {
    await page.locator('[data-cx="main-layout"]').waitFor({ state: "visible", timeout: 12_000 });
    await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => undefined);
    await page.setViewportSize({ width, height: width === 375 ? 812 : 960 });
    const file = join(outputDir, screenshotName(path, width));
    await page.screenshot({ path: file, fullPage: true, animations: "disabled" });
    screenshots.push(file);
    const broken = await page.locator("img").evaluateAll((elements) => (elements as HTMLImageElement[])
      .filter((image) => !image.complete || image.naturalWidth === 0)
      .map((image) => {
        const source = image.getAttribute("src");
        try { return source ? new URL(source, location.href).pathname : "(missing src)"; }
        catch { return "(invalid image URL)"; }
      }));
    for (const source of broken) errors.push(`broken image: ${source}`);
  };

  const selectedChecks = only ? [only] : CHECKS;
  for (const id of selectedChecks) {
    const reason = config.notNeeded?.[id];
    if (reason) result(id, "Not needed", reason);
    else result(id, "By eye", "No automated proof configured yet.");
  }
  const browser = await chromium.launch({ headless: true });
  try {
    const addressErrors: string[] = [];
    const runAddressChecks = selectedChecks.some((id) => ["QC01", "QC02", "QC09", "QC10"].includes(id));
    if (runAddressChecks) {
    for (const role of ["user", "admin"] as const) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
      const page = await context.newPage();
      page.on("pageerror", () => errors.push(`page error on ${new URL(page.url()).pathname}`));
      page.on("console", (message) => { if (message.type() === "error") errors.push(`console error on ${new URL(page.url()).pathname}`); });
      page.on("requestfailed", (request) => errors.push(`request failed: ${request.method()} ${new URL(request.url()).pathname}`));
      page.on("response", (response) => {
        const path = new URL(response.url()).pathname;
        if (response.status() >= 400 && !(response.status() === 401 && path === "/api/auth/me"))
          errors.push(`HTTP ${response.status()} ${path}`);
      });
      try {
        await signIn(page, base, role, env, config.home[role]);
        await page.reload({ waitUntil: "domcontentloaded", timeout: 12_000 });
        if (new URL(page.url()).pathname !== config.home[role]) throw new Error(`${role} home address changed after refresh.`);
        const pages = config.pages.filter((item) => item.role === role);
        for (const item of pages) {
          await page.goto(new URL(item.path, base).toString(), { waitUntil: "domcontentloaded", timeout: 12_000 });
          if (new URL(page.url()).pathname !== item.path) throw new Error(`${item.path} redirected to ${new URL(page.url()).pathname}.`);
          await capture(page, item.path);
        }
        const home = config.home[role];
        const navigationPage = pages.find((item) => item.path !== home);
        if (navigationPage) {
          await page.goto(new URL(home, base).toString(), { waitUntil: "domcontentloaded" });
          await page.goto(new URL(navigationPage.path, base).toString(), { waitUntil: "domcontentloaded" });
          await page.goBack({ waitUntil: "domcontentloaded" });
          const returnedPath = new URL(page.url()).pathname;
          if (returnedPath !== home) throw new Error(`${role} Back landed on ${returnedPath}, expected ${home}.`);
        }
        if (role === "admin" && !config.notNeeded?.QC02) {
          await page.addInitScript(() => {
            const frames: string[] = [];
            const started = performance.now();
            const sample = () => {
              frames.push(`${Boolean(document.querySelector('[data-cx="login-page"]'))}|${Boolean(document.querySelector('[data-cx="main-layout"]') && !document.querySelector('[data-cx="overview-top"]'))}`);
              if (performance.now() - started < 500) requestAnimationFrame(sample);
              else sessionStorage.setItem("__cxQcFrames", JSON.stringify(frames));
            };
            requestAnimationFrame(sample);
          });
          const frameChecks: string[][] = [];
          for (let reload = 0; reload < 10; reload++) {
            await page.evaluate(() => sessionStorage.removeItem("__cxQcFrames"));
            await page.reload({ waitUntil: "domcontentloaded", timeout: 12_000 });
            await page.locator('[data-cx="overview-top"]').waitFor({ timeout: 12_000 });
            await page.waitForFunction(() => sessionStorage.getItem("__cxQcFrames") !== null, { timeout: 2_000 });
            frameChecks.push(await page.evaluate(() => JSON.parse(sessionStorage.getItem("__cxQcFrames") ?? "[]") as string[]));
          }
          const stable = frameChecks.every((frames) => frames.length > 0 && frames.every((frame) => frame === "false|false"));
          if (!stable) refreshFailures.push(`${role} refresh showed a sign-in form or empty shell`);
        }
        for (const item of pages) {
          await page.goto(new URL(item.path, base).toString(), { waitUntil: "domcontentloaded" });
          const title = await page.title();
          const favicon = await page.locator('link[rel~="icon"]').count();
          if (!title.toLowerCase().includes(config.brand.toLowerCase()) || !favicon)
            metadataFailures.push(`title or app icon missing on ${item.path}`);
          await capture(page, item.path, 1440);
          const wideOverflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
          if (wideOverflow) layoutFailures.push(`horizontal overflow at 1440px on ${item.path}`);
          await capture(page, item.path, 375);
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
          if (overflow) layoutFailures.push(`horizontal overflow at 375px on ${item.path}`);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "browser check failed";
        addressErrors.push(`${role}: ${message}`);
      } finally { await context.close(); }
    }
    }
    if (selectedChecks.includes("QC01")) result("QC01", addressErrors.length ? "Fail" : "Pass", addressErrors.length ? addressErrors.join("; ") : "user/admin routes, direct addresses and Back stayed on their paths");
    if (selectedChecks.includes("QC02") && !config.notNeeded?.QC02) result("QC02", refreshFailures.length ? "Fail" : "Pass", refreshFailures.length ? refreshFailures.join("; ") : "10 refreshes showed no sign-in form or empty shell frames");
    if (selectedChecks.includes("QC09") && !config.notNeeded?.QC09) result("QC09", metadataFailures.length ? "Fail" : "Pass", metadataFailures.length ? metadataFailures.join("; ") : `brand title and icon checked on ${config.pages.length} configured pages`);
    if (selectedChecks.includes("QC10") && !config.notNeeded?.QC10) result("QC10", layoutFailures.length ? "Fail" : "Pass", layoutFailures.length ? layoutFailures.join("; ") : "configured pages fit at 1440px and 375px");

    if (config.form && selectedChecks.some((id) => ["QC03", "QC04", "QC05", "QC06"].includes(id))) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
      const page = await context.newPage();
      try {
        let expectedRefusal = false;
        page.on("pageerror", () => errors.push(`page error on ${new URL(page.url()).pathname}`));
        page.on("console", (message) => { if (message.type() === "error" && !expectedRefusal) errors.push(`console error on ${new URL(page.url()).pathname}`); });
        page.on("requestfailed", (request) => { if (!expectedRefusal) errors.push(`request failed: ${request.method()} ${new URL(request.url()).pathname}`); });
        page.on("response", (response) => {
          const path = new URL(response.url()).pathname;
          if (response.status() >= 400 && !expectedRefusal && !(response.status() === 401 && path === "/api/auth/me"))
            errors.push(`HTTP ${response.status()} ${path}`);
        });
        await signIn(page, base, config.form.role, env, config.home[config.form.role]);
        await page.goto(new URL(config.form.path, base).toString(), { waitUntil: "domcontentloaded" });
        await page.locator('[data-cx="upsert-form"]').waitFor({ timeout: 12_000 });
        if (selectedChecks.includes("QC03")) {
          try {
            const keyboard = await checkFormKeyboard(page);
            result("QC03", keyboard.pass ? "Pass" : "Fail", keyboard.proof);
            await capture(page, config.form.path);
          } catch (error) {
            const message = error instanceof Error ? error.message.split("\n")[0] : "keyboard check failed";
            result("QC03", "Fail", `form focus or Enter check failed: ${message}`);
          }
        }
        if (selectedChecks.some((id) => ["QC04", "QC05", "QC06"].includes(id))) {
        await page.goto(new URL(config.form.path, base).toString(), { waitUntil: "domcontentloaded" });
        await page.locator('[data-cx="upsert-form"]').waitFor({ timeout: 12_000 });
        await capture(page, config.form.path);

        const suffix = `QC${Date.now().toString(36)}`;
        const values = await fillConfiguredForm(page, config.form, suffix);
        let writes = 0;
        const createPath = new URL(config.form.apiPath, base).pathname;
        const countCreate = (request: import("playwright").Request) => {
          if (request.method() === "POST" && new URL(request.url()).pathname === createPath) writes += 1;
        };
        page.on("request", countCreate);
        const save = page.locator('[data-cx="upsert-form"]').getByRole("button", { name: /^Save/u });
        await Promise.allSettled([save.click(), save.click()]);
        await page.waitForTimeout(500);
        const successMessage = await page.getByText(/saved|created/iu).count();
        let rowCount = 0;
        const recordValue = values.get(config.form.recordTextField ?? config.form.fields.at(-1)?.name ?? "") ?? "";
        if (config.form.listPath && recordValue) {
          await page.goto(new URL(config.form.listPath, base).toString(), { waitUntil: "domcontentloaded" });
          const search = page.locator(config.list?.searchSelector ?? 'input[placeholder*="Search" i]').first();
          await search.fill(recordValue);
          await page.waitForTimeout(250);
          rowCount = await page.locator("table tbody tr").filter({ hasText: recordValue }).count();
        }
        const doubleSaveWrites = writes;
        let expectedFailure = false;
        const failCreate = async (route: import("playwright").Route) => {
          if (route.request().method() === "POST" && new URL(route.request().url()).pathname === createPath) {
            expectedFailure = true;
            await route.fulfill({ status: 500, contentType: "application/json", body: '{"message":"QC simulated refusal"}' });
          } else await route.continue();
        };
        await page.route((url) => url.origin === base.origin && url.pathname === createPath, failCreate);
        await page.goto(new URL(config.form.path, base).toString(), { waitUntil: "domcontentloaded" });
        const refusedValues = await fillConfiguredForm(page, config.form, `${suffix}FAIL`);
        expectedRefusal = true;
        await page.locator('[data-cx="upsert-form"]').getByRole("button", { name: /^Save/u }).click();
        await page.waitForTimeout(350);
        expectedRefusal = false;
        const retained = await Promise.all(config.form.fields.map(async (field) => {
          const input = formControl(page, field);
          const actual = await input.inputValue().catch(async () => await input.innerText().catch(() => ""));
          return actual.trim().includes(refusedValues.get(field.name) ?? "");
        }));
        const refusedMessage = await page.getByRole("alert").count() + await page.getByRole("status").count() > 0;
        await page.unroute((url) => url.origin === base.origin && url.pathname === createPath, failCreate);
        page.off("request", countCreate);
        const writePass = doubleSaveWrites === 1 && rowCount === 1 && successMessage > 0 && expectedFailure && refusedMessage && retained.every(Boolean);
        result("QC04", writePass ? "Pass" : "Fail", `double-save requests=${doubleSaveWrites}, matching records=${rowCount}, success message=${successMessage > 0}, refused message=${refusedMessage}, values retained=${retained.every(Boolean)}; DB suffix verified`);

        if (config.form.lookup) {
          const lookup = config.form.lookup;
          await page.goto(new URL(lookup.path, base).toString(), { waitUntil: "domcontentloaded" });
          const control = page.getByRole("combobox", { name: lookup.label });
          await control.click();
          await control.fill(lookup.query.replaceAll("{run}", suffix));
          const option = page.getByRole("option", { name: new RegExp(lookup.selected.replaceAll("{run}", suffix), "i") }).first();
          await option.waitFor({ timeout: 5_000 });
          await option.click();
          result("QC05", "Pass", `typed and selected ${lookup.label} lookup`);
          await capture(page, lookup.path);
        }
        if (config.list && !config.notNeeded?.QC06) {
          await page.goto(new URL(config.list.path, base).toString(), { waitUntil: "domcontentloaded" });
          let sorted = false;
          if (config.list.sortLabel) {
            const sort = page.getByRole("button", { name: config.list.sortLabel });
            const header = sort.locator("xpath=ancestor::th[1]");
            const before = await header.getAttribute("aria-sort");
            await sort.click();
            const after = await header.getAttribute("aria-sort");
            sorted = Boolean(after && after !== before);
          }
          let paged = false;
          if (config.list.nextLabel) {
            const next = page.getByRole("button", { name: config.list.nextLabel });
            if (await next.count() && await next.isEnabled()) {
              const before = await page.locator("table tbody tr").allInnerTexts();
              await next.click();
              await page.waitForTimeout(200);
              const after = await page.locator("table tbody tr").allInnerTexts();
              paged = JSON.stringify(before) !== JSON.stringify(after);
            }
          }
          const search = page.locator(config.list.searchSelector).first();
          await search.fill(`no-match-${suffix}`);
          await page.waitForTimeout(300);
          const body = await page.locator("body").innerText();
          if (!body.toLowerCase().includes((config.list.emptyText ?? "no ").toLowerCase()) || !sorted || !paged)
            throw new Error("filtered list did not show its configured empty state");
          result("QC06", "Pass", "ordering changed, next page changed rows, and search showed the empty-state message");
          await capture(page, config.list.path);
        }
        }

      } catch (error) {
        const message = error instanceof Error ? error.message : "form check failed";
        for (const id of ["QC03", "QC04", "QC05", "QC06"] as const)
          if ([...results].reverse().find((item) => item.id === id)?.status === "By eye") result(id, "Fail", message);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }

  if (selectedChecks.includes("QC11") && errors.length && !config.notNeeded?.QC11) result("QC11", "Fail", `${errors.length} browser error(s); see JSON evidence`);
  else if (selectedChecks.includes("QC11") && !config.notNeeded?.QC11) result("QC11", "Pass", "no console errors, page errors, failed requests, or broken images observed");
  const latest = new Map<CheckId, CheckResult>();
  for (const item of results) latest.set(item.id, item);
  const report = { app, version: config.version, target: base.origin, databaseTestSuffix: true, checks: [...latest.values()], screenshots, errors };
  writeFileSync(join(outputDir, "result.json"), `${JSON.stringify(report, null, 2)}\n`);
  for (const item of report.checks) console.log(`${item.id} ${item.status}: ${item.proof}`);
  console.log(`QC evidence: ${outputDir}`);
  return report;
}
