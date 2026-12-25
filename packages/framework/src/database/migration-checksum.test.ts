import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { migrationChecksum } from "./migration-checksum.ts";
import type { MigrationStep } from "./migrations.ts";

function step(source: string): MigrationStep {
  const js = ts.transpileModule(`(${source})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2024, removeComments: true },
  }).outputText;
  return runInNewContext(js) as MigrationStep;
}

test("migration checksums ignore layout, comments and types across source and built code", () => {
  const source = step('async (db: { add: Function }) => { /* comment */ await db.add("name", 1); }');
  const formatted = step("async (db: any) => {\n await db.add('name', 1); // note\n}");
  assert.equal(migrationChecksum(source), migrationChecksum(formatted));
  const built = step(source.toString());
  assert.equal(migrationChecksum(source), migrationChecksum(built));
  const typed = async (db: { add: (name: string, n: number) => Promise<void> }) => { await db.add("name", 1); };
  assert.equal(migrationChecksum(typed as unknown as MigrationStep), migrationChecksum(built));
  for (const changed of ["async db => { await db.add('other', 1); }", "async db => { await db.add('name', 2); }", "async db => { await db.remove('name', 1); }"])
    assert.notEqual(migrationChecksum(source), migrationChecksum(step(changed)));
  assert.notEqual(migrationChecksum({ up: source }), migrationChecksum({ up: source, down: formatted }));
});
