import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { migrationChecksum } from "./migration-checksum.ts";
import type { Migration } from "./migrations.ts";

test("whole-file checksums ignore formatting and build-only text while noticing constants", () => {
  const dir = mkdtempSync(join(tmpdir(), "migration-checksum-"));
  const src = join(dir, "migration.ts"), distDir = join(dir, "dist"), dist = join(distDir, "migration.js");
  try {
    mkdirSync(distDir);
    const original = `import type { ColumnSpec } from "./columns.ts";\nimport { helper } from "./columns.ts";\nconst columns: ColumnSpec[] = [["name", "varchar(20)"]];\nexport const migration = { source: import.meta.url, up: async db => { await import("./lazy.ts"); return db.add(helper(columns)); } };\n`;
    writeFileSync(src, original);
    writeFileSync(join(dir, "columns.ts"), 'export const helper = value => value;\n');
    writeFileSync(join(distDir, "columns.js"), 'export const helper = value => value;\n');
    writeFileSync(join(dir, "lazy.ts"), "export const value = 1;\n");
    writeFileSync(join(distDir, "lazy.js"), "export const value = 1;\n");
    writeFileSync(dist, `"use strict";\nimport { helper } from "./columns.js";\nconst columns = [["name", "varchar(20)"]];\nexport const migration = { source: import.meta.url, up: async db => { await import("./lazy.js"); return db.add(helper(columns)); } };\n//# sourceMappingURL=migration.js.map\n`);
    const source: Migration = { source: pathToFileURL(src).href, up: async () => {} };
    const built: Migration = { source: pathToFileURL(dist).href, up: async () => {} };
    assert.equal(migrationChecksum(source, "001_names"), migrationChecksum(built, "001_names"));
    writeFileSync(join(dir, "columns.ts"), 'export const helper = value => value + 1;\n');
    assert.notEqual(migrationChecksum(source, "001_names"), migrationChecksum(built, "001_names"));
    writeFileSync(join(dir, "columns.ts"), 'export const helper = value => value;\n');
    writeFileSync(src, original.replace("varchar(20)", "varchar(30)"));
    assert.notEqual(migrationChecksum(source, "001_names"), migrationChecksum(built, "001_names"));
    assert.equal(migrationChecksum({ up: async () => {} }, "002_missing"), undefined);
    assert.notEqual(migrationChecksum(source, "001_names"), migrationChecksum(source, "002_names"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
