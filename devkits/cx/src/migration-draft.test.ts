import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { root } from "./core/paths.ts";
import { makePage } from "./make-page.ts";
import { makeMigration } from "./make-migration.ts";
import { makeModule } from "./make-module.ts";
import { webRoutes } from "./make-page.ts";

function addCurrentWebFoundation(appRoot: string) {
  const webRoot = join(appRoot, "web");
  mkdirSync(join(webRoot, "src"), { recursive: true });
  writeFileSync(join(appRoot, "package.json"), JSON.stringify({ dependencies: {
    "@tanstack/react-query": "^5.0.0",
    "@tanstack/react-router": "^1.0.0",
  } }));
  writeFileSync(join(webRoot, "src", "app.tsx"), "QueryClientProvider RouterProvider");
  writeFileSync(join(webRoot, "src", "list-route-state.ts"), "export type RouteSearch = Record<string, unknown>;");
}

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
    addCurrentWebFoundation(appRoot);
    await makeModule(appSlug, "sample", "name:text", { dryRun: false, force: false });
    await makeMigration(appSlug, "sample", "add_note", { dryRun: false, force: false });
    const initial = readFileSync(
      join(appRoot, "api/src/modules/sample/sample.migration.ts"),
      "utf8",
    );
    const generatedTest = readFileSync(
      join(appRoot, "api/src/modules/sample/sample.test.ts"),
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
    assert.match(generatedTest, /reference-chain tests follow assist\/patterns\/Pattern-1\.md/iu);
  } finally {
    assert.equal(dirname(resolve(appRoot)), resolve(join(root, "apps")));
    rmSync(appRoot, { recursive: true, force: true });
  }
});

test("grouped migrations are written where the registry imports them", async () => {
  const appSlug = `groupmigration${randomBytes(4).toString("hex")}`;
  const appRoot = join(root, "apps", appSlug);
  try {
    mkdirSync(appRoot, { recursive: true });
    writeFileSync(
      join(appRoot, "cx.app.json"),
      JSON.stringify({ name: appSlug, port: 5099, entities: [] }),
    );
    addCurrentWebFoundation(appRoot);
    await makeModule(appSlug, "places", "name:text", {
      dryRun: false,
      force: false,
      group: "common/location",
    });
    await makeMigration(appSlug, "places", "add_area", { dryRun: false, force: false });

    const groupedMigration = join(
      appRoot,
      "api/src/modules/common/location/places/migrations/002_add_area.ts",
    );
    const flatMigration = join(appRoot, "api/src/modules/places/migrations/002_add_area.ts");
    const registry = readFileSync(join(appRoot, "api/src/modules/index.ts"), "utf8");
    assert.equal(existsSync(groupedMigration), true);
    assert.equal(existsSync(flatMigration), false);
    assert.match(
      registry,
      /\.\/common\/location\/places\/migrations\/002_add_area\.ts/u,
    );
    assert.equal(
      existsSync(join(appRoot, "api/src/modules/common/location/places/migrations/002_add_area.ts")),
      true,
    );
  } finally {
    assert.equal(dirname(resolve(appRoot)), resolve(join(root, "apps")));
    rmSync(appRoot, { recursive: true, force: true });
  }
});

test("reference-data generation creates and wires an empty set without replacing approved rows", async () => {
  const appSlug = `refdata${randomBytes(4).toString("hex")}`;
  const appRoot = join(root, "apps", appSlug);
  const referencePath = join(
    appRoot,
    "api/src/modules/common/location/places/places.reference.ts",
  );
  try {
    mkdirSync(appRoot, { recursive: true });
    writeFileSync(
      join(appRoot, "cx.app.json"),
      JSON.stringify({ name: appSlug, port: 5099, entities: [] }),
    );
    addCurrentWebFoundation(appRoot);
    await makeModule(appSlug, "places", "name:text", {
      dryRun: false,
      force: false,
      group: "common/location",
      referenceData: true,
    });

    const generated = readFileSync(referencePath, "utf8");
    const module = readFileSync(
      join(appRoot, "api/src/modules/common/location/places/places.module.ts"),
      "utf8",
    );
    const config = JSON.parse(readFileSync(join(appRoot, "cx.app.json"), "utf8")) as {
      entities: Array<{ slug: string; referenceData?: boolean }>;
    };
    assert.match(generated, /rows: \[\]/u, "generation adds no unapproved seed rows");
    assert.match(generated, /satisfies ReferenceDataSet/u);
    assert.match(module, /import \{ placesReference \} from "\.\/places\.reference\.ts"/u);
    assert.match(module, /referenceData: \[placesReference\]/u);
    assert.equal(config.entities.find((item) => item.slug === "places")?.referenceData, true);

    const approved = `${generated}\n// approved reference data marker\n`;
    writeFileSync(referencePath, approved);
    await makeModule(
      appSlug,
      "places",
      "name:text",
      { dryRun: false, force: true, group: "common/location", referenceData: true },
    );
    assert.equal(readFileSync(referencePath, "utf8"), approved);
  } finally {
    assert.equal(dirname(resolve(appRoot)), resolve(join(root, "apps")));
    rmSync(appRoot, { recursive: true, force: true });
  }
});

test("grouped line modules import grouped contracts and sibling module files", async () => {
  const appSlug = `grouplines${randomBytes(4).toString("hex")}`;
  const appRoot = join(root, "apps", appSlug);
  try {
    mkdirSync(appRoot, { recursive: true });
    writeFileSync(
      join(appRoot, "cx.app.json"),
      JSON.stringify({ name: appSlug, port: 5099, entities: [] }),
    );
    addCurrentWebFoundation(appRoot);
    await makeModule(appSlug, "orders", "items:lines(item)", {
      dryRun: false,
      force: false,
      group: "common/location",
    });
    await makeModule(appSlug, "item", "name:text", {
      dryRun: false,
      force: false,
      group: "common/location",
      lineOf: "orders",
    });

    const parentContract = readFileSync(
      join(appRoot, "shared/common/location/orders/orders.contract.ts"),
      "utf8",
    );
    const parentModule = readFileSync(
      join(appRoot, "api/src/modules/common/location/orders/orders.module.ts"),
      "utf8",
    );
    assert.match(
      parentContract,
      new RegExp(`from "@${appSlug}/shared/common/location/item"`, "u"),
    );
    assert.match(parentModule, /from "\.\.\/item\/item\.module\.ts"/u);
    assert.equal(
      existsSync(join(appRoot, "shared/common/location/item/item.contract.ts")),
      true,
    );
    assert.equal(
      existsSync(join(appRoot, "api/src/modules/common/location/item/item.module.ts")),
      true,
    );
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
    addCurrentWebFoundation(appRoot);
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
    assert.match(list, /list\(\{ per_page: 500, page: 1 \}\)/u);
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

test("cx make page tracks its generated routes for future safe regeneration", async () => {
  const appSlug = `pagetest${randomBytes(4).toString("hex")}`;
  const appRoot = join(root, "apps", appSlug);
  try {
    mkdirSync(appRoot, { recursive: true });
    writeFileSync(join(appRoot, "cx.app.json"), JSON.stringify({ name: appSlug, port: 5099, entities: [] }));
    addCurrentWebFoundation(appRoot);
    await makePage(appSlug, "widgets", "name:text", { dryRun: false, force: false });
    const manifest = JSON.parse(readFileSync(join(appRoot, ".cx/generated.json"), "utf8")) as Record<string, string>;
    assert.ok(manifest[`apps/${appSlug}/web/src/generated/routes.tsx`]);
  } finally {
    assert.equal(dirname(resolve(appRoot)), resolve(join(root, "apps")));
    rmSync(appRoot, { recursive: true, force: true });
  }
});

test("page and module generation refuse older apps without changing them", async () => {
  const appSlug = `legacytest${randomBytes(4).toString("hex")}`;
  const appRoot = join(root, "apps", appSlug);
  const configPath = join(appRoot, "cx.app.json");
  try {
    mkdirSync(appRoot, { recursive: true });
    writeFileSync(configPath, JSON.stringify({ name: appSlug, port: 5099, entities: [] }, null, 2));
    const before = readFileSync(configPath, "utf8");
    await assert.rejects(
      makePage(appSlug, "widgets", "name:text", { dryRun: false, force: false }),
      /Cannot generate a page.*missing the create-app routing foundation.*No files were changed/u,
    );
    await assert.rejects(
      makeModule(appSlug, "widgets", "name:text", { dryRun: false, force: false }),
      /Cannot generate a module.*missing the create-app routing foundation.*No files were changed/u,
    );
    assert.equal(readFileSync(configPath, "utf8"), before);
    assert.equal(existsSync(join(appRoot, "web", "src", "generated")), false);
    assert.equal(existsSync(join(appRoot, "web", "src", "modules")), false);
  } finally {
    assert.equal(dirname(resolve(appRoot)), resolve(join(root, "apps")));
    rmSync(appRoot, { recursive: true, force: true });
  }
});
