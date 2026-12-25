import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Add the source-file marker to existing typed migration and seed declarations in one app. */
export function watchMigrations(appRoot: string): number {
  const apiRoot = join(appRoot, "api/src");
  const files: string[] = [];
  function walk(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules") walk(path);
      } else if (/\.tsx?$/u.test(entry.name)) files.push(path);
    }
  }
  walk(apiRoot);
  let changed = 0;
  for (const path of files) {
    const original = readFileSync(path, "utf8");
    if (!/:\s*Migration\s*=\s*\{/u.test(original)) continue;
    const updated = original.replace(/(:\s*Migration\s*=\s*\{)(?!\s*source\s*:\s*import\.meta\.url)/gu, "$1\n  source: import.meta.url,");
    if (updated !== original) {
      writeFileSync(path, updated);
      changed += 1;
    }
  }
  return changed;
}
