import { chromium, type APIResponse, type BrowserContext, type Page, type Route } from "playwright";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";

const CHECKS = ["QC01", "QC02", "QC03", "QC04", "QC05", "QC06", "QC09", "QC10", "QC11"] as const;
type CheckId = (typeof CHECKS)[number];
type CheckStatus = "Pass" | "Fail" | "By eye" | "Not needed";
type CheckResult = { id: CheckId; status: CheckStatus; proof: string };
type Qc02Frame = { login: boolean; ready: boolean; loader: boolean };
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
  testCopy?: {
    version: string;
    database: string;
    port: number;
    cwd: string;
    args: string[];
    releaseMetadataPath: string;
    databaseSource?: { path: string; property: string };
  };
};
type RuntimeAttestation = { app: string; version: string; database: string; host: "127.0.0.1"; port: number; pid: number; title: string; databaseSource: string; launcher: string };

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

export function selectQcChecks(only?: CheckId, notNeeded: Partial<Record<CheckId, string>> = {}) {
  const selected = only ? [only] : [...CHECKS];
  return { selected, runnable: selected.filter((id) => !notNeeded[id]) };
}

export function qc02FramesPass(frames: Qc02Frame[]) {
  return frames.length > 0 && frames.every((frame) => !frame.login && (frame.ready || frame.loader));
}

export function qcCoverageResult(id: CheckId, completed: number, expected: number, failures: string[], proof: string): CheckResult {
  if (failures.length) return { id, status: "Fail", proof: failures.join("; ") };
  if (completed < expected) return { id, status: "Fail", proof: `check ran ${completed}/${expected} required times; ${proof}` };
  return { id, status: "Pass", proof };
}

export function qc11Result(visitedPages: number, expectedPages: number, errors: string[]): CheckResult {
  if (visitedPages < expectedPages) {
    const details = errors.length ? `; diagnostics: ${errors.join("; ")}` : "";
    return { id: "QC11", status: "Fail", proof: `only ${visitedPages}/${expectedPages} configured page(s) were visited; browser health coverage is incomplete${details}.` };
  }
  if (errors.length) return { id: "QC11", status: "Fail", proof: `${errors.length} browser error(s); see JSON evidence` };
  return { id: "QC11", status: "Pass", proof: `no console errors, page errors, failed requests, or broken images across ${visitedPages} visited page(s)` };
}

export function qc05RoundTripResult(label: string, selected: boolean, reopened: boolean, retained: boolean): CheckResult {
  if (!selected) return { id: "QC05", status: "Fail", proof: `${label} lookup could not be selected.` };
  if (!reopened) return { id: "QC05", status: "Fail", proof: `${label} was selected, but no saved-value edit/reopen round-trip was completed.` };
  if (!retained) return { id: "QC05", status: "Fail", proof: `${label} selected value was not retained after reopening the saved record.` };
  return { id: "QC05", status: "Pass", proof: `${label} selected value survived save and edit/reopen.` };
}

export function qcExitCode(checks: CheckResult[]) {
  return checks.some((check) => check.status === "Fail") ? 1 : 0;
}

export function redactQcText(value: string, secrets: Iterable<string>) {
  let safe = value;
  for (const secret of [...secrets].filter(Boolean).sort((a, b) => b.length - a.length)) safe = safe.split(secret).join("[redacted]");
  return safe;
}

export function isOffOriginRedirect(testOrigin: string, requestUrl: string, status: number, location?: string) {
  if (status < 300 || status > 399 || !location) return false;
  try { return new URL(location, requestUrl).origin !== testOrigin; }
  catch { return true; }
}

export async function installQcOriginGuard(
  context: BrowserContext,
  testOrigin: string,
  blocked: string[],
  probe: (route: Route) => Promise<{ status: number; location?: string; response?: APIResponse }> = async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    return { status: response.status(), location: response.headers().location, response };
  },
) {
  await context.route("**/*", async (route) => {
    let requested: URL;
    try { requested = new URL(route.request().url()); }
    catch {
      blocked.push("blocked invalid request URL");
      await route.abort("blockedbyclient");
      return;
    }
    if (requested.origin !== testOrigin) {
      blocked.push(`blocked off-origin request to ${requested.origin}${requested.pathname}`);
      await route.abort("blockedbyclient");
      return;
    }
    try {
      const response = await probe(route);
      if (isOffOriginRedirect(testOrigin, requested.toString(), response.status, response.location)) {
        const destination = new URL(response.location!, requested);
        blocked.push(`blocked off-origin ${response.status} redirect to ${destination.origin}${destination.pathname}`);
        await route.abort("blockedbyclient");
        return;
      }
      if (response.response) await route.fulfill({ response: response.response });
      else await route.fallback();
    } catch {
      blocked.push(`test-origin request failed at ${requested.pathname}`);
      await route.abort("failed");
    }
  });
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

async function requireFreeLoopbackPort(port: number) {
  const server = createServer();
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", () => rejectListen(new Error(`QC test port ${port} is already in use.`)));
    server.listen(port, "127.0.0.1", () => server.close((error) => error ? rejectListen(error) : resolveListen()));
  });
}

async function readAttestedListener(origin: string, brand: string, child: ChildProcess, deadline: number) {
  let lastError = "listener did not answer";
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error("QC test-copy launcher exited before listener attestation.");
    try {
      let current = new URL(origin);
      let response: Response | undefined;
      for (let redirects = 0; redirects <= 5; redirects++) {
        response = await fetch(current, { redirect: "manual", signal: AbortSignal.timeout(750) });
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get("location");
          if (!location) throw new Error("listener redirect omitted its destination");
          const next = new URL(location, current);
          if (next.origin !== origin) throw new Error("listener redirected outside its attested origin");
          current = next;
          continue;
        }
        break;
      }
      if (!response || !response.ok) throw new Error(`listener returned HTTP ${response?.status ?? "no status"}`);
      const html = await response.text();
      const title = /<title[^>]*>([^<]*)<\/title>/iu.exec(html)?.[1]?.trim() ?? "";
      if (!title.toLowerCase().includes(brand.toLowerCase())) throw new Error("listener title does not match the configured app brand");
      return title;
    } catch (error) { lastError = error instanceof Error ? error.message : "listener did not attest"; }
    await new Promise((resolveWait) => setTimeout(resolveWait, 200));
  }
  throw new Error(`QC test-copy listener attestation failed: ${lastError}.`);
}

async function stopQcChild(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill();
  await Promise.race([
    once(child, "exit"),
    new Promise((resolveTimeout) => setTimeout(resolveTimeout, 3_000)),
  ]);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill("SIGKILL");
    await Promise.race([once(child, "exit"), new Promise((resolveTimeout) => setTimeout(resolveTimeout, 1_000))]);
  }
}

async function startQcTestCopy(root: string, app: string, config: QcConfig, env: Map<string, string>) {
  const copy = config.testCopy;
  if (!copy) throw new Error(`No QC-owned test-copy launcher is configured for ${app}; refusing to use an unattested listener.`);
  const livePorts = readLivePorts();
  if (!Number.isInteger(copy.port) || copy.port < 1 || copy.port > 65_535 || livePorts.has(copy.port))
    throw new Error("Configured QC test-copy port is invalid or listed as a live app port.");
  const database = requireTestDatabase(copy.database);
  if (env.get("DB_NAME") !== database) throw new Error("QC app .env DB_NAME does not match the configured test-copy database.");
  if (copy.version !== config.version) throw new Error("QC test-copy release version does not match its app profile.");
  const metadataPath = resolve(copy.releaseMetadataPath);
  if (!existsSync(metadataPath)) throw new Error("QC test-copy release metadata is missing.");
  const release = JSON.parse(readFileSync(metadataPath, "utf8")) as { app?: string; version?: string };
  if (release.app !== app || release.version !== copy.version) throw new Error("QC test-copy release metadata does not match the requested app and version.");
  const launcher = resolve(copy.cwd || root, copy.args[0] ?? "");
  if (!copy.args[0] || !existsSync(launcher)) throw new Error("QC test-copy launcher file is missing.");
  let databaseSource = "launcher arguments";
  if (copy.databaseSource) {
    const sourcePath = resolve(copy.databaseSource.path);
    if (!existsSync(sourcePath)) throw new Error("QC test-copy database attestation file is missing.");
    const source = JSON.parse(readFileSync(sourcePath, "utf8")) as Record<string, unknown>;
    if (source[copy.databaseSource.property] !== database) throw new Error("QC test-copy launcher database does not match its retained test DB source.");
    const launcherText = readFileSync(launcher, "utf8");
    if (!launcherText.includes(copy.databaseSource.path.replaceAll("\\", "/"))) throw new Error("QC launcher does not read the verified test DB source.");
    databaseSource = sourcePath;
  } else if (!copy.args.includes(database)) throw new Error("QC test-copy launcher arguments do not name the attested test DB.");
  await requireFreeLoopbackPort(copy.port);
  const child = spawn(process.execPath, copy.args, {
    cwd: resolve(copy.cwd || root),
    env: { ...process.env, HOST: "127.0.0.1", PORT: String(copy.port), DB_NAME: database },
    stdio: "ignore",
    windowsHide: true,
  });
  try {
    if (!child.pid) throw new Error("QC test-copy launcher could not be started.");
    const origin = `http://127.0.0.1:${copy.port}`;
    const title = await readAttestedListener(origin, config.brand, child, Date.now() + 30_000);
    await new Promise((resolveStable) => setTimeout(resolveStable, 100));
    if (child.exitCode !== null || child.signalCode !== null) throw new Error("QC test-copy launcher exited after its listener answered.");
    return {
      attestation: { app, version: copy.version, database, host: "127.0.0.1" as const, port: copy.port, pid: child.pid ?? -1, title, databaseSource, launcher } satisfies RuntimeAttestation,
      stop: async () => stopQcChild(child),
    };
  } catch (error) {
    await stopQcChild(child);
    throw error;
  }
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

export async function waitForQcEntryState(page: Page, timeout = 12_000): Promise<"login" | "overview"> {
  await page.waitForFunction(() => {
    const visible = (selector: string) => {
      const element = document.querySelector(selector);
      return Boolean(element?.getClientRects().length);
    };
    return visible('[data-cx="login-page"]') || visible('[data-cx="overview-top"]');
  }, undefined, { timeout });
  return await page.locator('[data-cx="login-page"]').isVisible().catch(() => false) ? "login" : "overview";
}

async function signIn(page: Page, base: URL, role: "user" | "admin", env: Map<string, string>, home: string) {
  await page.goto(new URL(home, base).toString(), { waitUntil: "domcontentloaded", timeout: 12_000 });
  if (await waitForQcEntryState(page) === "login") {
    const login = envLogin(env, role);
    await page.getByLabel("Email").fill(login.email);
    await page.getByLabel("Password").fill(login.password);
    const invalidInputs = await page.locator("input:invalid").count();
    const emailValid = await page.getByLabel("Email").evaluate((element) => (element as HTMLInputElement).validity.valid);
    if (invalidInputs || !emailValid) throw new Error(`sign-in form validation blocked submission (${invalidInputs} invalid input(s), email valid=${emailValid}); credentials were not sent.`);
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

export async function runQc(root: string, app: string, rawUrl?: string, only?: CheckId) {
  const config = readConfig(root, app);
  const envPath = join(root, "apps", app, ".env");
  if (!existsSync(envPath)) throw new Error(`Test copy has no .env: ${join(root, "apps", app)}.`);
  const env = parseQcEnv(readFileSync(envPath, "utf8"));
  if (!config.testCopy) throw new Error(`No QC-owned test-copy launcher is configured for ${app}; refusing an unattested URL.`);
  const expectedOrigin = `http://127.0.0.1:${config.testCopy.port}`;
  if (rawUrl && validateQcTarget(rawUrl, readLivePorts()).origin !== expectedOrigin)
    throw new Error(`QC URL must match the self-started test copy at ${expectedOrigin}.`);
  if (!selectQcChecks(only, config.notNeeded).runnable.length)
    return runQcAtTarget(root, app, expectedOrigin, only, null);
  const managed = await startQcTestCopy(root, app, config, env);
  try { return await runQcAtTarget(root, app, expectedOrigin, only, managed.attestation); }
  finally { await managed.stop(); }
}

async function runQcAtTarget(root: string, app: string, rawUrl: string, only: CheckId | undefined, runtimeAttestation: RuntimeAttestation | null) {
  const config = readConfig(root, app);
  const { selected: selectedChecks, runnable: runnableChecks } = selectQcChecks(only, config.notNeeded);
  const appRoot = join(root, "apps", app);
  const envPath = join(appRoot, ".env");
  if (!existsSync(envPath)) throw new Error(`Test copy has no .env: ${appRoot}.`);
  const env = parseQcEnv(readFileSync(envPath, "utf8"));
  const dbName = requireTestDatabase(env.get("DB_NAME") ?? "");
  const base = validateQcTarget(rawUrl, readLivePorts());
  if ((env.get("HOST") ?? "127.0.0.1") !== "127.0.0.1") throw new Error("QC app .env must bind the test copy to 127.0.0.1.");
  if (runnableChecks.length && (!runtimeAttestation || runtimeAttestation.app !== app || runtimeAttestation.version !== config.version || runtimeAttestation.database !== dbName || runtimeAttestation.port !== Number(base.port)))
    throw new Error("QC runtime attestation does not match the app, release, test database, and listener port.");
  const runId = new Date().toISOString().replace(/[-:.TZ]/gu, "").slice(0, 14);
  const outputDir = join(root, ".temp/qc", app, runId);
  mkdirSync(outputDir, { recursive: true });
  const results: CheckResult[] = [];
  const screenshots: string[] = [];
  const errors: string[] = [];
  const diagnostics: string[] = [];
  const blockedRequests: string[] = [];
  const refreshFailures: string[] = [];
  const metadataFailures: string[] = [];
  const layoutFailures: string[] = [];
  const envSecrets = [...env.values()];
  const result = (id: CheckId, status: CheckStatus, proof: string) => results.push({ id, status, proof: redactQcText(proof, envSecrets) });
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

  for (const id of selectedChecks) {
    const reason = config.notNeeded?.[id];
    if (reason) result(id, "Not needed", reason);
    else result(id, "By eye", "No automated proof configured yet.");
  }
  const browser = runnableChecks.length ? await chromium.launch({ headless: true }) : undefined;
  let visitedPages = 0;
  try {
    const addressErrors: string[] = [];
    if (runnableChecks.includes("QC01") && !config.pages.length) addressErrors.push("QC01 has no configured page paths to visit.");
    let completedRoles = 0;
    let refreshSets = 0;
    let metadataChecks = 0;
    let layoutChecks = 0;
    const runAddressChecks = runnableChecks.some((id) => ["QC01", "QC02", "QC09", "QC10", "QC11"].includes(id));
    if (runAddressChecks) {
    for (const role of ["user", "admin"] as const) {
      const context = await browser!.newContext({ viewport: { width: 1440, height: 960 }, serviceWorkers: "block" });
      await installQcOriginGuard(context, base.origin, blockedRequests);
      const page = await context.newPage();
      const authResponses: string[] = [];
      page.on("pageerror", () => errors.push(`page error on ${new URL(page.url()).pathname}`));
      page.on("console", (message) => { if (message.type() === "error") errors.push(`console error on ${new URL(page.url()).pathname}`); });
      page.on("requestfailed", (request) => errors.push(`request failed: ${request.method()} ${new URL(request.url()).pathname}`));
      page.on("response", (response) => {
        const path = new URL(response.url()).pathname;
        if (path === "/login" || path.startsWith("/api/")) authResponses.push(`${response.request().method()} ${response.status()} ${path}`);
        if (response.status() >= 400 && !(response.status() === 401 && path === "/api/auth/me"))
          errors.push(`HTTP ${response.status()} ${path}`);
      });
      try {
        await signIn(page, base, role, env, config.home[role]);
        if (runnableChecks.includes("QC01")) {
          await page.reload({ waitUntil: "domcontentloaded", timeout: 12_000 });
          if (new URL(page.url()).pathname !== config.home[role]) throw new Error(`${role} home address changed after refresh.`);
        }
        const pages = config.pages.filter((item) => item.role === role);
        if (runnableChecks.includes("QC01")) {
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
        }
        if (role === "admin" && runnableChecks.includes("QC02")) {
          await page.addInitScript(() => {
            const frames: Qc02Frame[] = [];
            const started = performance.now();
            const visible = (selector: string) => {
              const element = document.querySelector(selector);
              if (!element) return false;
              const style = getComputedStyle(element);
              return element.getClientRects().length > 0 && style.visibility !== "hidden" && style.display !== "none";
            };
            const sample = () => {
              frames.push({
                login: visible('[data-cx="login-page"]'),
                ready: visible('[data-cx="main-layout"]') && visible('[data-cx="overview-top"]'),
                loader: visible('[data-cx="loading"], [role="progressbar"], [aria-busy="true"]'),
              });
              if (performance.now() - started < 500) requestAnimationFrame(sample);
              else sessionStorage.setItem("__cxQcFrames", JSON.stringify(frames));
            };
            requestAnimationFrame(sample);
          });
          for (let reload = 0; reload < 10; reload++) {
            await page.evaluate(() => sessionStorage.removeItem("__cxQcFrames"));
            await page.reload({ waitUntil: "domcontentloaded", timeout: 12_000 });
            await page.locator('[data-cx="overview-top"]').waitFor({ timeout: 12_000 });
            await page.waitForFunction(() => sessionStorage.getItem("__cxQcFrames") !== null, { timeout: 2_000 });
            const frames = await page.evaluate(() => JSON.parse(sessionStorage.getItem("__cxQcFrames") ?? "[]") as Qc02Frame[]);
            refreshSets++;
            if (!qc02FramesPass(frames)) refreshFailures.push(`admin refresh ${reload + 1} showed a sign-in form, empty shell, or unready page`);
          }
        }
        if (runnableChecks.some((id) => ["QC09", "QC10", "QC11"].includes(id))) {
          for (const item of pages) {
            await page.goto(new URL(item.path, base).toString(), { waitUntil: "domcontentloaded" });
            if (runnableChecks.includes("QC09")) {
              const title = await page.title();
              const favicon = await page.locator('link[rel~="icon"]').count();
              if (!title.toLowerCase().includes(config.brand.toLowerCase()) || !favicon)
                metadataFailures.push(`title or app icon missing on ${item.path}`);
              metadataChecks++;
              if (!runnableChecks.includes("QC10") && !runnableChecks.includes("QC11")) await capture(page, item.path);
            }
            if (runnableChecks.includes("QC10")) {
              await capture(page, item.path, 1440);
              const wideOverflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
              if (wideOverflow) layoutFailures.push(`horizontal overflow at 1440px on ${item.path}`);
              layoutChecks++;
              await capture(page, item.path, 375);
              const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
              if (overflow) layoutFailures.push(`horizontal overflow at 375px on ${item.path}`);
              layoutChecks++;
              visitedPages++;
            } else if (runnableChecks.includes("QC11")) {
              await capture(page, item.path);
              visitedPages++;
            }
          }
        }
        completedRoles++;
      } catch (error) {
        const message = error instanceof Error ? error.message : "browser check failed";
        addressErrors.push(`${role}: ${message}`);
        const observed = await page.evaluate(() => ({
          path: location.pathname,
          loginVisible: Boolean(document.querySelector('[data-cx="login-page"]')?.getClientRects().length),
          mainLayoutVisible: Boolean(document.querySelector('[data-cx="main-layout"]')?.getClientRects().length),
          overviewVisible: Boolean(document.querySelector('[data-cx="overview-top"]')?.getClientRects().length),
          invalidInputs: document.querySelectorAll('input:invalid').length,
          emailInputValid: (document.querySelector('input[type="email"]') as HTMLInputElement | null)?.validity.valid ?? null,
          alerts: [...document.querySelectorAll('[role="alert"], [aria-live="assertive"]')]
            .map((element) => element.textContent?.trim()).filter(Boolean).slice(0, 3),
        })).catch(() => null);
        const auth = authResponses.length ? authResponses.join(", ") : "no auth POST response observed";
        diagnostics.push(`${role}: ${message}; ${auth}${observed ? `; observed path=${observed.path}, login=${observed.loginVisible}, main-layout=${observed.mainLayoutVisible}, overview=${observed.overviewVisible}, invalid-inputs=${observed.invalidInputs}, email-valid=${observed.emailInputValid}${observed.alerts.length ? `, alerts=${observed.alerts.join(" | ")}` : ""}` : "; page state unavailable"}`);
      } finally { await context.close(); }
    }
    }
    if (runnableChecks.includes("QC01")) {
      const check = qcCoverageResult("QC01", completedRoles, 2, addressErrors, "user/admin routes, direct addresses and Back stayed on their paths");
      result(check.id, check.status, check.proof);
    }
    if (runnableChecks.includes("QC02")) {
      const check = qcCoverageResult("QC02", refreshSets, 10, refreshFailures, "10 refreshes showed a visible app or allowed loader without sign-in flashes or empty shells");
      result(check.id, check.status, check.proof);
    }
    if (runnableChecks.includes("QC09")) {
      const check = qcCoverageResult("QC09", metadataChecks, Math.max(1, config.pages.length), metadataFailures, `brand title and icon checked on ${config.pages.length} configured pages`);
      result(check.id, check.status, check.proof);
    }
    if (runnableChecks.includes("QC10")) {
      const check = qcCoverageResult("QC10", layoutChecks, Math.max(2, config.pages.length * 2), layoutFailures, "configured pages fit at 1440px and 375px");
      result(check.id, check.status, check.proof);
    }

    if (config.form && runnableChecks.some((id) => ["QC03", "QC04", "QC05", "QC06"].includes(id))) {
      const context = await browser!.newContext({ viewport: { width: 1440, height: 960 }, serviceWorkers: "block" });
      await installQcOriginGuard(context, base.origin, blockedRequests);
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
        if (runnableChecks.includes("QC03")) {
          try {
            await page.goto(new URL(config.form.path, base).toString(), { waitUntil: "domcontentloaded" });
            await page.locator('[data-cx="upsert-form"]').waitFor({ timeout: 12_000 });
            const keyboard = await checkFormKeyboard(page);
            result("QC03", keyboard.pass ? "Pass" : "Fail", keyboard.proof);
            await capture(page, config.form.path);
          } catch (error) {
            const message = error instanceof Error ? error.message.split("\n")[0] : "keyboard check failed";
            result("QC03", "Fail", `form focus or Enter check failed: ${message}`);
          }
        }
        const suffix = `QC${Date.now().toString(36)}`;
        if (runnableChecks.includes("QC04")) {
          try {
            await page.goto(new URL(config.form.path, base).toString(), { waitUntil: "domcontentloaded" });
            await page.locator('[data-cx="upsert-form"]').waitFor({ timeout: 12_000 });
            await capture(page, config.form.path);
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
          } catch (error) {
            result("QC04", "Fail", error instanceof Error ? error.message : "write check failed");
          }
        }
        if (runnableChecks.includes("QC05")) {
          try {
            if (!config.form.lookup) throw new Error("QC05 has no lookup configured for this form.");
            const lookup = config.form.lookup;
            await page.goto(new URL(lookup.path, base).toString(), { waitUntil: "domcontentloaded" });
            const control = page.getByRole("combobox", { name: lookup.label });
            await control.click();
            await control.fill(lookup.query.replaceAll("{run}", suffix));
            const option = page.getByRole("option", { name: new RegExp(lookup.selected.replaceAll("{run}", suffix), "i") }).first();
            await option.waitFor({ timeout: 5_000 });
            await option.click();
            const check = qc05RoundTripResult(lookup.label, true, false, false);
            result(check.id, check.status, `typed and selected ${lookup.label}; ${check.proof}`);
            await capture(page, lookup.path);
          } catch (error) {
            result("QC05", "Fail", error instanceof Error ? error.message : "lookup check failed");
          }
        }
        if (runnableChecks.includes("QC06")) {
          try {
            if (!config.list) throw new Error("QC06 has no runnable list configuration.");
            const list = config.list;
          await page.goto(new URL(list.path, base).toString(), { waitUntil: "domcontentloaded" });
          let sorted = false;
          if (list.sortLabel) {
            const sort = page.getByRole("button", { name: list.sortLabel });
            const header = sort.locator("xpath=ancestor::th[1]");
            const before = await header.getAttribute("aria-sort");
            await sort.click();
            const after = await header.getAttribute("aria-sort");
            sorted = Boolean(after && after !== before);
          }
          let paged = false;
          let paginationProof = "";
          if (list.nextLabel) {
            const next = page.getByRole("button", { name: list.nextLabel });
            if (await next.count() && await next.isEnabled()) {
              const before = await page.locator("table tbody tr").allInnerTexts();
              await next.click();
              await page.waitForFunction((previous) => JSON.stringify(Array.from(document.querySelectorAll("table tbody tr"), (row) => (row as HTMLElement).innerText)) !== JSON.stringify(previous), before, { timeout: 2_000 });
              const after = await page.locator("table tbody tr").allInnerTexts();
              paged = before.length > 0 && after.length > 0 && JSON.stringify(before) !== JSON.stringify(after);
              if (paged) paginationProof = `Next changed real row evidence (${before.length} rows to ${after.length} rows)`;
            } else throw new Error("QC06 pagination was not exercised: the configured Next control is missing or disabled.");
          }
          const search = page.locator(list.searchSelector).first();
          await search.fill(`no-match-${suffix}`);
          await page.waitForTimeout(300);
          const body = await page.locator("body").innerText();
          if (!sorted || !paged) throw new Error("QC06 needs working ordering and real second-page row changes before it can pass.");
          if (!body.toLowerCase().includes((list.emptyText ?? "no ").toLowerCase()))
            throw new Error("filtered list did not show its configured empty state");
          result("QC06", "Pass", `ordering changed, ${paginationProof}, and search showed the empty-state message`);
          await capture(page, list.path);
          } catch (error) {
            result("QC06", "Fail", error instanceof Error ? error.message : "list check failed");
          }
        }

      } catch (error) {
        const message = error instanceof Error ? error.message : "form check failed";
        diagnostics.push(`form: ${message}`);
        for (const id of ["QC03", "QC04", "QC05", "QC06"] as const)
          if (runnableChecks.includes(id) && [...results].reverse().find((item) => item.id === id)?.status === "By eye") result(id, "Fail", message);
      } finally { await context.close(); }
    }
  } finally { await browser?.close(); }

  if (runnableChecks.includes("QC11")) {
    const check = qc11Result(visitedPages, Math.max(1, config.pages.length), [...errors, ...blockedRequests, ...diagnostics]);
    result(check.id, check.status, check.proof);
  }
  for (const id of runnableChecks) {
    if ([...results].reverse().find((item) => item.id === id)?.status === "By eye")
      result(id, "Fail", "check did not execute; required page or form work was not reached");
  }
  const latest = new Map<CheckId, CheckResult>();
  for (const item of results) latest.set(item.id, item);
  const report = {
    app,
    version: config.version,
    target: base.origin,
    databaseTestSuffix: true,
    runtimeAttestation,
    checks: [...latest.values()],
    screenshots,
    errors: errors.map((error) => redactQcText(error, envSecrets)),
    diagnostics: diagnostics.map((error) => redactQcText(error, envSecrets)),
    blockedRequests,
  };
  writeFileSync(join(outputDir, "result.json"), `${JSON.stringify(report, null, 2)}\n`);
  for (const item of report.checks) console.log(`${item.id} ${item.status}: ${item.proof}`);
  console.log(`QC evidence: ${outputDir}`);
  return report;
}
