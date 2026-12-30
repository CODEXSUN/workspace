import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { root } from "./core/paths.ts";
import { makeMigration } from "./make-migration.ts";
import { makeModule } from "./make-module.ts";
import { webRoutes } from "./make-page.ts";

test("new module and later migration stubs keep unfinished migrations as drafts", () => {
  for (const stub of ["migration.stub", "migration-extend.stub", "migration-change.stub"]) {
    const source = readFileSync(new URL(`../stubs/module/${stub}`, import.meta.url), "utf8");
    assert.match(source, /draft: true/u, `${stub} marks the migration as a draft`);
    assert.match(source, /remove draft/u, `${stub} explains how to finish the migration`);
  }
  const seed = readFileSync(new URL("../stubs/module/seed.stub", import.meta.url), "utf8");
  assert.doesNotMatch(seed, /draft: true/u, "a seed behind a draft waits at the migration barrier");
});

test("cx make module and cx make migration write draft files", async () => {
  const appSlug = `drafttest${randomBytes(4).toString("hex")}`;
  const appRoot = join(root, "apps", appSlug);
  try {
    mkdirSync(appRoot, { recursive: true });
    writeFileSync(
      join(appRoot, "cx.app.json"),
      JSON.stringify({ name: appSlug, port: 5099, entities: [] }),
    );
    await makeModule(appSlug, "sample", "name:text", { dryRun: false, force: false });
    await makeMigration(appSlug, "sample", "add_note", { dryRun: false, force: false });
    const initial = readFileSync(
      join(appRoot, "api/src/modules/sample/sample.migration.ts"),
      "utf8",
    );
    const later = readFileSync(
      join(appRoot, "api/src/modules/sample/migrations/002_add_note.ts"),
      "utf8",
    );
    assert.match(initial, /draft: true/u);
    assert.match(later, /draft: true/u);
    assert.match(initial, /remove draft/u);
    assert.match(later, /remove draft/u);
  } finally {
    assert.equal(dirname(resolve(appRoot)), resolve(join(root, "apps")));
    rmSync(appRoot, { recursive: true, force: true });
  }
});

test("reference lists keep 500 rows and batch id hydration at 200", async () => {
  const appSlug = `reflist${randomBytes(4).toString("hex")}`;
  const appRoot = join(root, "apps", appSlug);
  try {
    mkdirSync(appRoot, { recursive: true });
    writeFileSync(
      join(appRoot, "cx.app.json"),
      JSON.stringify({ name: appSlug, port: 5099, entities: [] }),
    );
    await makeModule(appSlug, "clients", "name:text", { dryRun: false, force: false });
    await makeModule(appSlug, "regions", "name:text", { dryRun: false, force: false });
    await makeModule(appSlug, "groups", "name:text,region_id:ref(regions)", {
      dryRun: false,
      force: false,
    });
    await makeModule(
      appSlug,
      "requests",
      "client_id:ref(clients),group_id:ref(groups),title:text",
      { dryRun: false, force: false },
    );
    const list = readFileSync(join(appRoot, "web/src/modules/requests/list.page.tsx"), "utf8");
    const module = readFileSync(
      join(appRoot, "api/src/modules/requests/requests.module.ts"),
      "utf8",
    );
    assert.match(list, /list\(\{ per_page: 500 \}\)/u);
    assert.match(list, /Math\.ceil\(ids\.length \/ 200\)/u);
    assert.match(list, /Promise\.all\(\s*batches\.map/u);
    assert.match(list, /batch\.join\(","\)/u);
    assert.match(module, /target: "regions"/u);
    assert.match(module, /target: "groups"/u);
  } finally {
    assert.equal(dirname(resolve(appRoot)), resolve(join(root, "apps")));
    rmSync(appRoot, { recursive: true, force: true });
  }
});

test("common Location routes are available in both user and admin desks", async () => {
  const source = await webRoutes({
    entities: [
      { slug: "country", group: "common/location", label: "Country", singular: "Country", desk: "user" },
    ],
  } as never);
  assert.match(source, /item\.desk === desk/u);
  assert.match(source, /desk === "admin" && item\.group === "common\/location"/u);
});
