import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { migrationChecksum } from "./migration-checksum.ts";
import type { Migration } from "./migrations.ts";

function watched(path: string, exportName: string): Migration {
  return { source: `${pathToFileURL(path).href}#${exportName}`, up: async () => {} };
}

test("migration checksums include only the selected export and declarations it uses", () => {
  const dir = mkdtempSync(join(tmpdir(), "migration-checksum-"));
  const path = join(dir, "migrations.ts");
  try {
    const original = `const columns = ["id"];
const usedHelper = (rows) => rows;
const unusedHelper = (rows) => rows;
export const firstMigration = { source: import.meta.url + "#firstMigration", up: db => db.add(usedHelper(columns)) };
export const secondMigration = { source: import.meta.url + "#secondMigration", up: db => db.add(usedHelper(columns)) };
`;
    writeFileSync(path, original);
    const first = watched(path, "firstMigration"),
      second = watched(path, "secondMigration");
    const firstHash = migrationChecksum(first, "001_first");
    assert.ok(firstHash?.startsWith("3:"));
    assert.notEqual(firstHash, migrationChecksum(second, "001_first"));
    assert.notEqual(firstHash, migrationChecksum(first, "002_first"));

    writeFileSync(
      path,
      `${original}export const laterMigration = { source: import.meta.url + "#laterMigration", up: async () => {} };\n`,
    );
    assert.equal(
      migrationChecksum(first, "001_first"),
      firstHash,
      "a later migration in the file is independent",
    );
    writeFileSync(
      path,
      original.replace(
        "const unusedHelper = (rows) => rows;",
        "const unusedHelper = (rows) => rows.reverse();",
      ),
    );
    assert.equal(
      migrationChecksum(first, "001_first"),
      firstHash,
      "unused helpers do not affect a checksum",
    );
    writeFileSync(path, original.replace('["id"]', '["id", "label"]'));
    assert.notEqual(
      migrationChecksum(first, "001_first"),
      firstHash,
      "used constants are included",
    );
    writeFileSync(path, original.replace("rows) => rows;", "rows) => rows.reverse();"));
    assert.notEqual(migrationChecksum(first, "001_first"), firstHash, "used helpers are included");
    assert.equal(migrationChecksum(watched(path, "missingExport"), "003_missing"), undefined);
    assert.equal(migrationChecksum({ up: async () => {} }, "004_function"), undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the draft marker is not part of a migration checksum", () => {
  const dir = mkdtempSync(join(tmpdir(), "migration-draft-checksum-"));
  const path = join(dir, "draft.migration.ts");
  try {
    const marked = `export const draftMigration = { draft: true, source: import.meta.url + "#draftMigration", up: async db => db.add("id") };\n`;
    writeFileSync(path, marked);
    const migration = watched(path, "draftMigration");
    const checksum = migrationChecksum(migration, "002_draft");
    writeFileSync(path, marked.replace("draft: true, ", ""));
    assert.equal(migrationChecksum(migration, "002_draft"), checksum);
    writeFileSync(
      path,
      marked.replace('db.add("id")', 'db.add("id", "label")').replace("draft: true, ", ""),
    );
    assert.notEqual(migrationChecksum(migration, "002_draft"), checksum);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("module imports are not followed, while explicitly named migration data is", () => {
  const dir = mkdtempSync(join(tmpdir(), "migration-data-"));
  const path = join(dir, "sample.seed.ts"),
    module = join(dir, "sample.module.ts"),
    data = join(dir, "sample.data.ts");
  try {
    writeFileSync(module, "export const sampleModule = { seed: async () => {} };\n");
    writeFileSync(data, 'export const rows = [{ name: "A" }];\n');
    writeFileSync(
      path,
      `import { sampleModule } from "./sample.module.ts";\nimport { rows } from "./sample.data.ts";\nexport const sampleSeed = { source: import.meta.url + "#sampleSeed", up: db => sampleModule.seed(db, rows) };\n`,
    );
    const seed = watched(path, "sampleSeed");
    const initial = migrationChecksum(seed, "901_seed_sample");
    writeFileSync(
      module,
      "export const sampleModule = { seed: async () => { throw Error('changed'); } };\n",
    );
    assert.equal(migrationChecksum(seed, "901_seed_sample"), initial);
    writeFileSync(data, 'export const rows = [{ name: "B" }];\n');
    assert.notEqual(migrationChecksum(seed, "901_seed_sample"), initial);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("source and dist checksum the same selected migration and data imports", () => {
  const dir = mkdtempSync(join(tmpdir(), "migration-dist-"));
  const srcDir = join(dir, "src"),
    distDir = join(dir, "dist");
  const src = join(srcDir, "migration.ts"),
    dist = join(distDir, "migration.js");
  try {
    mkdirSync(srcDir);
    mkdirSync(distDir);
    writeFileSync(
      join(srcDir, "columns.columns.ts"),
      'export const columns = [["name", "varchar(20)"]];\n',
    );
    writeFileSync(
      join(distDir, "columns.columns.js"),
      'export const columns = [["name", "varchar(20)"]];\n',
    );
    writeFileSync(
      src,
      `import type { ColumnSpec } from "./types.ts";\nimport { columns } from "./columns.columns.ts";\nconst unused = 1;\nexport const migration = { source: import.meta.url + "#migration", up: db => db.add(columns) };\n`,
    );
    writeFileSync(
      dist,
      `"use strict";\nimport { columns } from "./columns.columns.js";\nexport const migration = { source: import.meta.url + "#migration", up: db => db.add(columns) };\n//# sourceMappingURL=migration.js.map\n`,
    );
    assert.equal(
      migrationChecksum(watched(src, "migration"), "001_columns"),
      migrationChecksum(watched(dist, "migration"), "001_columns"),
    );
    assert.equal(readFileSync(src, "utf8").includes("unused"), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
