import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

type MeasureEntity = { slug: string; kind?: string; lineOf?: string; desk?: string };

type WidthMeasurement = {
  panel: number;
  left: number;
  content: number;
  right: number;
  viewportOverflow: boolean;
};

/** Measure every generated list and new-form route at each requested browser width. */
export async function measureApp(
  root: string,
  appSlug: string,
  origin: string,
  widths: number[],
  storageState?: string,
) {
  const appRoot = join(root, "apps", appSlug);
  const configPath = join(appRoot, "cx.app.json");
  if (!existsSync(configPath)) throw new Error(`App ${appSlug} does not exist.`);
  const config = JSON.parse(readFileSync(configPath, "utf8")) as { entities: MeasureEntity[] };
  const routes = config.entities
    .filter((entity) => entity.kind === "module" && !entity.lineOf)
    .flatMap((entity) => {
      const desk = entity.desk === "admin" || entity.desk === "sa" ? entity.desk : "app";
      return [`/${desk}/${entity.slug}`, `/${desk}/${entity.slug}/new`];
    });
  if (!routes.length) throw new Error(`App ${appSlug} has no generated module pages to measure.`);

  const statePath = storageState ? resolve(storageState) : undefined;
  if (statePath && !existsSync(statePath)) throw new Error(`Storage state does not exist: ${statePath}`);
  const browser = await chromium.launch({ headless: true });
  const measurements: Array<{ width: number; route: string; value: WidthMeasurement }> = [];
  try {
    for (const width of widths) {
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        ...(statePath ? { storageState: statePath } : {}),
      });
      try {
        const page = await context.newPage();
        for (const route of routes) {
          const url = new URL(route, origin).toString();
          await page.goto(url, { waitUntil: "domcontentloaded" });
          try {
            await page.locator('[data-cx="workspace-content"]').waitFor({ timeout: 15_000 });
          } catch {
            throw new Error(
              `${route} did not render WorkspaceCanvas. Sign in first and pass --storage-state <file>.`,
            );
          }
          const value = await page.evaluate(() => {
            const panel = document.querySelector<HTMLElement>('[data-cx="workspace-canvas"]');
            const content = document.querySelector<HTMLElement>('[data-cx="workspace-content"]');
            if (!panel || !content) throw new Error("WorkspaceCanvas measurement nodes are missing.");
            const panelRect = panel.getBoundingClientRect();
            const contentRect = content.getBoundingClientRect();
            const round = (number: number) => Math.round(number * 10) / 10;
            return {
              panel: round(panelRect.width),
              left: round(contentRect.left - panelRect.left),
              content: round(contentRect.width),
              right: round(panelRect.right - contentRect.right),
              viewportOverflow: document.documentElement.scrollWidth > window.innerWidth,
            };
          });
          measurements.push({ width, route, value });
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }

  console.log(`cx measure ${appSlug}: ${measurements.length} generated pages`);
  console.log("width  route                          panel  left  content  right  overflow");
  for (const { width, route, value } of measurements) {
    console.log(
      `${String(width).padEnd(6)} ${route.padEnd(30)} ${String(value.panel).padStart(5)} ${String(value.left).padStart(5)} ${String(value.content).padStart(8)} ${String(value.right).padStart(6)} ${value.viewportOverflow ? "yes" : "no"}`,
    );
  }
}
