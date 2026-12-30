import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { checkApp } from "./check.ts";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "cx-check-"));
  const app = join(root, "apps", "demo");
  const put = (path: string, content: string) => {
    const file = join(app, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  };
  const entities: {
    slug: string;
    kind: string;
    referenceData?: boolean;
    lineOf?: string;
    fields: { name: string; type: string; sample?: string; ref?: string }[];
  }[] = [
    {
      slug: "request",
      kind: "module",
      fields: [{ name: "samples", type: "lines", sample: "sample" }],
    },
    {
      slug: "sample",
      kind: "module",
      lineOf: "request",
      fields: [{ name: "tests", type: "ticks", ref: "lab-tests" }],
    },
    { slug: "lab-tests", kind: "module", fields: [] },
  ];
  const config = () => put("cx.app.json", JSON.stringify({ entities }));
  config();
  for (const entity of entities) {
    const slug = entity.slug;
    put(
      "shared/" + slug + "/" + slug + ".contract.ts",
      slug === "request"
        ? "samples: field.lines(SampleSchema),"
        : slug === "sample"
          ? `
export const sampleTestsTicksSchema = z.object({ code: field.text("Code") });
const SampleSchema = defineSchema({
  tests: z
    .union([z.array(z.string()), field.lines(sampleTestsTicksSchema)])
    .transform((rows) => rows.map((row) => (typeof row === "string" ? { code: row } : row)))
    .pipe(field.lines(sampleTestsTicksSchema)),
});
`
          : "",
    );
    for (const part of ["module", "service", "migration", "seed", "test"])
      put(
        "api/src/modules/" + slug + "/" + slug + "." + part + ".ts",
        part === "migration"
          ? "const migration: Migration = { down: () => {} };"
          : part === "module" && slug === "sample"
            ? 'const options = { lineOf: "request" };'
            : "",
      );
    if (!entity.lineOf)
      for (const file of ["api.ts", "list.page.tsx", "form.page.tsx"])
        put(
          "web/src/modules/" + slug + "/" + file,
          slug === "request" && file === "form.page.tsx"
            ? '{\n  name: "samples",\n  type: "lines",\n  fields: [{\n    name: "tests",\n    type: "ticks"\n  }]\n}'
            : "",
        );
  }
  const check = () => {
    const logs: string[] = [];
    const original = console.log;
    console.log = (...args: unknown[]) => {
      logs.push(args.join(" "));
    };
    try {
      return { count: checkApp(root, "demo"), logs: logs.join("\n") };
    } finally {
      console.log = original;
    }
  };
  return {
    root,
    put,
    entities,
    config,
    check,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

test("check requires shared print components and rejects local print styles", () => {
  const f = fixture();
  try {
    f.put("web/src/modules/request/print.page.tsx", "<main>Request</main>");
    f.put("web/src/print.css", "@media print { @page { size: A4; } }");
    const result = f.check();
    assert.match(result.logs, /print pages must use PrintLayout and PrintSheet/u);
    assert.match(result.logs, /use PrintLayout and PrintSheet for print styles/u);
    assert.match(
      result.logs,
      /WARN\s+apps\/demo\/api\/src\/modules\/request\/request\.migration\.ts.*migrate:watch/u,
    );
    f.put(
      "api/src/modules/request/request.migration.ts",
      'export const requestMigration: Migration = { source: import.meta.url + "#requestMigration", up: async () => {}, down: async () => {} };',
    );
    f.put("web/src/modules/request/print.page.tsx", "<PrintLayout><PrintSheet /></PrintLayout>");
    f.put("web/src/print.css", "");
    assert.doesNotMatch(
      f.check().logs,
      /WARN\s+apps\/demo\/api\/src\/modules\/request\/request\.migration\.ts/u,
    );
    assert.equal(f.check().count, 0);
  } finally {
    f.cleanup();
  }
});

test("check requires firm migrations and rejects direct firm-scoped module queries", () => {
  const f = fixture();
  try {
    f.put(
      "api/src/modules/request/request.module.ts",
      "export const request = { firmScoped: true };\n",
    );
    f.put("api/src/migrations.ts", "export const migrations = { ...appMigrations };\n");
    f.put(
      "api/src/modules/request/request.service.ts",
      "const rows = await this.db.selectFrom('requests').selectAll();\n",
    );
    const result = f.check();
    assert.match(result.logs, /firmScopeMigrations\(appModules\)/u);
    assert.match(result.logs, /firm-scoped module query bypasses the shared scoped repository/u);
  } finally {
    f.cleanup();
  }
});

test("check fails while a migration remains marked as a draft", () => {
  const f = fixture();
  try {
    f.put(
      "api/src/modules/request/request.migration.ts",
      'export const requestMigration: Migration = { draft: true, source: import.meta.url + "#requestMigration", up: async () => {}, down: async () => {} };',
    );
    const result = f.check();
    assert.match(
      result.logs,
      /FAIL\s+apps\/demo\/api\/src\/modules\/request\/request\.migration\.ts.*unfinished draft migration requestMigration/u,
    );
    assert.ok(result.count > 0);
  } finally {
    f.cleanup();
  }
});

test("check accepts nested lines and standalone tick references", () => {
  const f = fixture();
  try {
    assert.equal(f.check().count, 0);
  } finally {
    f.cleanup();
  }
});

test("check requires declared reference data to be imported and registered", () => {
  const f = fixture();
  try {
    const request = f.entities[0];
    assert.ok(request);
    request.referenceData = true;
    f.config();
    f.put("api/src/modules/request/request.reference.ts", "export const requestReference = {};\n");
    f.put("api/src/modules/request/request.module.ts", "export const requestModule = {};\n");

    const missing = f.check();
    assert.match(missing.logs, /must import its declared reference file/u);
    assert.match(missing.logs, /must register its declared reference set/u);

    f.put(
      "api/src/modules/request/request.module.ts",
      'import { requestReference } from "./request.reference.ts";\nexport const requestModule = { referenceData: [requestReference] };\n',
    );
    assert.equal(f.check().count, 0);
  } finally {
    f.cleanup();
  }
});

test("check warns when a desk shell keeps its own greeting function", () => {
  const f = fixture();
  try {
    f.put(
      "web/src/desks/desk-shell.tsx",
      "function greeting(hour = new Date().getHours()) { return hour < 12 ? 'Good morning' : 'Good evening'; }",
    );
    const result = f.check();
    assert.equal(result.count, 0);
    assert.match(
      result.logs,
      /WARN\s+apps\/demo\/web\/src\/desks\/desk-shell\.tsx\s+desk-shell has its own greeting/u,
    );
  } finally {
    f.cleanup();
  }
});

test("check rejects app-owned WorkspaceCanvas and list-page widths", () => {
  const f = fixture();
  try {
    f.put("web/src/desks/desk.tsx", '<WorkspaceCanvas width={listRoute ? "full" : "default"} />');
    f.put("web/src/modules/request/list.css", '[data-cx="list-page"] { max-width: 80%; }');
    const result = f.check();
    assert.match(result.logs, /WorkspaceCanvas width must use the shared default/u);
    assert.match(result.logs, /list-page width must come from the shared WorkspaceCanvas/u);

    f.put("web/src/desks/desk.tsx", "<WorkspaceCanvas />");
    f.put("web/src/modules/request/list.css", '[data-cx="list-page"] { display: grid; }');
    assert.equal(f.check().count, 0);
  } finally {
    f.cleanup();
  }
});

test("check rejects app-owned navigation and direct browser history writes", () => {
  const f = fixture();
  try {
    f.put("web/src/navigation.ts", "export const navigate = () => {};\n");
    f.put("web/src/modules/request/list.page.tsx", "window.history.pushState({}, '', '/request');\n");
    f.put("web/src/modules/request/form.page.tsx", "window.history.replaceState({}, '', '/request');\n");
    const result = f.check();
    assert.match(result.logs, /remove app-owned navigation\.ts and use TanStack Router/u);
    assert.equal((result.logs.match(/use TanStack Router instead of writing window\.history/gu) ?? []).length, 2);
    unlinkSync(join(f.root, "apps", "demo", "web/src/navigation.ts"));
    f.put("web/src/modules/request/list.page.tsx", 'import { useQuery } from "@tanstack/react-query";\nimport { useNavigate } from "@tanstack/react-router";\nconst path = window.location.pathname;\n');
    f.put("web/src/modules/request/form.page.tsx", '{\n  name: "samples",\n  type: "lines",\n  fields: [{\n    name: "tests",\n    type: "ticks"\n  }]\n}');
    const clean = f.check();
    assert.equal(clean.count, 0, clean.logs);
  } finally {
    f.cleanup();
  }
});

test("check rejects tabs wrapping a form and permits sibling tabs", () => {
  const f = fixture();
  try {
    const path = "web/src/modules/request/form.page.tsx";
    f.put(path, "<Tabs><UpsertForm /></Tabs>");
    assert.match(f.check().logs, /use UpsertForm tabs instead/u);
    f.put(
      path,
      "<><Tabs>Other</Tabs><UpsertForm tabs={sections} />{name: 'samples', type: 'lines', fields: [{name: 'tests', type: 'ticks'}]}</>",
    );
    assert.equal(f.check().count, 0);
  } finally {
    f.cleanup();
  }
});
test("check rejects missing references and independent line module access", () => {
  const f = fixture();
  try {
    const field = f.entities[0]?.fields[0];
    assert.ok(field);
    field.sample = "missing";
    f.config();
    f.put(
      "api/src/modules/sample/sample.module.ts",
      'const options = { lineOf: "request", defaults: {} };',
    );
    f.put("web/src/generated/routes.tsx", '{ slug: "sample" }');
    f.put("web/src/desks/user/menu.ts", 'const menu = ["/sample", "sample.view"];');
    f.put("web/src/modules/request/custom.tsx", "<UpsertFormTicks />");
    const result = f.check();
    assert.match(result.logs, /lines must refer/u);
    assert.match(result.logs, /not referenced/u);
    assert.match(result.logs, /own permissions or routes/u);
    assert.match(result.logs, /own menu or routes/u);
    assert.match(result.logs, /own permissions/u);
    assert.match(result.logs, /configured UpsertForm/u);
  } finally {
    f.cleanup();
  }
});

test("check reports a ref field with a missing target module", () => {
  const f = fixture();
  try {
    f.entities[0]?.fields.push({ name: "shop_id", type: "ref", ref: "missing" });
    f.config();
    const result = f.check();
    assert.match(result.logs, /ref must refer to another standalone module/u);
  } finally {
    f.cleanup();
  }
});

test("check tells older ref pages to regenerate", () => {
  const f = fixture();
  try {
    f.entities.push({ slug: "shops", kind: "module", fields: [{ name: "name", type: "text" }] });
    f.entities[0]?.fields.push({ name: "shop_id", type: "ref", ref: "shops" });
    f.config();
    const result = f.check();
    assert.match(result.logs, /ref lookup page is outdated; rerun cx make module/u);
    assert.match(result.logs, /ref list page is outdated; rerun cx make module/u);
  } finally {
    f.cleanup();
  }
});

test("check resolves an app ID when its folder has a different name", () => {
  const root = mkdtempSync(join(tmpdir(), "cx-check-renamed-folder-"));
  const appRoot = join(root, "apps", "logicx3s");
  mkdirSync(appRoot, { recursive: true });
  writeFileSync(join(appRoot, "cx.app.json"), JSON.stringify({ name: "logic3s", entities: [] }));
  try {
    assert.equal(checkApp(root, "logic3s"), 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("check rejects hand-written tick configs and missing tick modules", () => {
  const f = fixture();
  try {
    const field = f.entities[1]?.fields[0];
    assert.ok(field);
    field.ref = "missing";
    f.config();
    f.put("web/src/modules/request/custom.tsx", 'const field = { type: "ticks" };');
    const result = f.check();
    assert.match(result.logs, /ticks must refer/u);
    assert.match(result.logs, /hand-written lines or ticks/u);
  } finally {
    f.cleanup();
  }
});

test("check rejects altered tick validation even when it contains field.lines", () => {
  const f = fixture();
  try {
    f.put(
      "shared/sample/sample.contract.ts",
      `
export const sampleTestsTicksSchema = z.object({ code: field.text("Code") });
const SampleSchema = defineSchema({
  tests: z.union([z.array(z.number()), field.lines(sampleTestsTicksSchema)])
    .transform((rows) => rows.map((row) => (typeof row === "string" ? { code: row } : row)))
    .pipe(field.lines(sampleTestsTicksSchema)),
});
`,
    );
    const result = f.check();
    assert.match(result.logs, /contract rule written by hand/u);
    assert.match(result.logs, /ticks field tests must use the generated/u);
  } finally {
    f.cleanup();
  }
});
