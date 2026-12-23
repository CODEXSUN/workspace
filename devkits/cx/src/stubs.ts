import { existsSync, readdirSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { root, stubRoot } from "./core/paths.ts";
import { fail, slug } from "./core/text.ts";

/** cx stub publish <app>: gives an app its own copy of the stubs. */

/** cx stub publish <app>: copies the default stubs into the app so it can change them. Never overwrites. */
export async function publishStubs(appName: string) {
  const appRoot = join(root, "apps", slug(appName));
  if (!existsSync(join(appRoot, "cx.app.json"))) fail(`App ${appName} does not exist.`);
  for (const group of readdirSync(stubRoot)) {
    await mkdir(join(appRoot, "stubs", group), { recursive: true });
    for (const file of readdirSync(join(stubRoot, group))) {
      const target = join(appRoot, "stubs", group, file);
      if (existsSync(target)) {
        console.log(`  = ${relative(root, target)} (kept)`);
        continue;
      }
      await writeFile(target, await readFile(join(stubRoot, group, file), "utf8"));
      console.log(`  + ${relative(root, target)}`);
    }
  }
}
