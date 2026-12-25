import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { watchMigrations } from "./migration-watch.ts";

test("migrate:watch assigns each typed migration its exported constant name", () => {
  const root = mkdtempSync(join(tmpdir(), "cx-migration-watch-"));
  try {
    const api = join(root, "api/src/modules/demo");
    mkdirSync(api, { recursive: true });
    const migration = join(api, "demo.migration.ts"),
      seed = join(api, "demo.seed.ts");
    writeFileSync(
      migration,
      "export const demoMigration: Migration = { source: import.meta.url, up: async () => {} };\nexport const secondMigration: Migration = { up: async () => {} };\n",
    );
    writeFileSync(seed, "export const demoSeed: Migration = { up: async () => {} };\n");
    assert.equal(watchMigrations(root), 2);
    assert.match(readFileSync(migration, "utf8"), /source: import\.meta\.url \+ "#demoMigration"/u);
    assert.match(
      readFileSync(migration, "utf8"),
      /source: import\.meta\.url \+ "#secondMigration"/u,
    );
    assert.match(readFileSync(seed, "utf8"), /source: import\.meta\.url \+ "#demoSeed"/u);
    assert.equal(watchMigrations(root), 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
