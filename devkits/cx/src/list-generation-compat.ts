import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fail } from "./core/text.ts";

/** Refuse to emit TanStack list pages into apps that do not provide their runtime foundation. */
export async function assertListGenerationCompatible(appRoot: string, appSlug: string, kind: "page" | "module") {
  const missing: string[] = [];
  const webRoot = join(appRoot, "web");
  const packagePath = join(appRoot, "package.json");
  const appPath = join(webRoot, "src", "app.tsx");
  if (!existsSync(join(webRoot, "src", "list-route-state.ts"))) missing.push("web/src/list-route-state.ts");

  let packageSource = "";
  if (existsSync(packagePath)) packageSource = await readFile(packagePath, "utf8");
  else missing.push("package.json");
  try {
    const webPackage = JSON.parse(packageSource) as { dependencies?: Record<string, string> };
    if (!webPackage.dependencies?.["@tanstack/react-router"]) missing.push("@tanstack/react-router");
    if (kind === "module" && !webPackage.dependencies?.["@tanstack/react-query"]) missing.push("@tanstack/react-query");
  } catch {
    if (packageSource) missing.push("valid package.json dependencies");
  }

  let appSource = "";
  if (existsSync(appPath)) appSource = await readFile(appPath, "utf8");
  else missing.push("web/src/app.tsx");
  if (!appSource.includes("RouterProvider")) missing.push("RouterProvider in web/src/app.tsx");
  if (kind === "module" && !appSource.includes("QueryClientProvider")) missing.push("QueryClientProvider in web/src/app.tsx");

  if (missing.length) {
    fail(
      `Cannot generate a ${kind} for ${appSlug}: this app is missing the create-app routing foundation (${[...new Set(missing)].join(", ")}). No files were changed. Upgrade the app to the current TanStack Router foundation${kind === "module" ? " and Query foundation" : ""}, then rerun cx make ${kind}.`,
    );
  }
}
