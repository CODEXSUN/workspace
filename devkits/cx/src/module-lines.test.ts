import assert from "node:assert/strict";
import { test } from "node:test";
import type { AppConfig, EntityConfig } from "./core/types.ts";
import { formParts, lineParts, publicService } from "./module-lines.ts";
import { moduleField } from "./fields.ts";

const parent: EntityConfig = {
  slug: "requests", label: "Requests", singular: "Request", kind: "module",
  fields: [
    { name: "urgent", type: "bool" },
    { name: "samples", type: "lines", sample: "request-samples", min: 1, max: 4 },
  ],
};
const child: EntityConfig = {
  slug: "request-samples", label: "Request Samples", singular: "Request Sample", kind: "module",
  lineOf: "requests",
  fields: [{ name: "tests", type: "ticks", ref: "lab-tests", min: 1, max: 3 }],
};
const config: AppConfig = { name: "demo", port: 5000, entities: [parent, child] };

test("lines mount child modules and enforce bounds in the shared contract", () => {
  const parts = lineParts("demo", parent, config, "requests");
  assert.match(parts.schema(parent.fields[1]!), /field\.lines\(RequestSampleSchema, \{ min: 1 \}\)\.max\(4\)/u);
  assert.match(parts.mounts, /module: requestSamplesModule/u);
  assert.match(parts.moduleImports, /request-samples\.module\.ts/u);
});

test("ticks create parent-owned storage and preserve nested form metadata", () => {
  const parts = lineParts("demo", child, config, "request_samples");
  assert.equal(parts.parentTable, "requests");
  assert.match(parts.tickCreates, /column\.parent\("parent", "request_samples"\)/u);
  assert.match(parts.schema(child.fields[0]!), /\.max\(3\)/u);
  const form = formParts(parent, config);
  assert.deepEqual(form.tree, { samples: { tests: "ticks" } });
  assert.deepEqual(form.refs, ["lab-tests"]);
  assert.match(form.fields, /type: "ticks"/u);
  assert.match(form.fields, /minBlocks: 1, maxBlocks: 4/u);
  assert.match(publicService("Request", form.tree, true), /prepareRecord/u);
});

test("ref fields use a single required or optional lookup value", () => {
  const shop: EntityConfig = { slug: "shops", label: "Shops", singular: "Shop", kind: "module", fields: [{ name: "name", type: "text" }] };
  const category: EntityConfig = { slug: "categories", label: "Categories", singular: "Category", kind: "module", fields: [{ name: "shop_id", type: "ref", ref: "shops", optional: false, unique: false }] };
  const refsConfig: AppConfig = { name: "demo", port: 5000, entities: [shop, category] };
  const output = moduleField(category.fields[0]!, "Category");
  assert.match(output.zod, /field\.reference\("Shop Id"\)/u);
  assert.equal(output.column, 'column.reference("shop_id", false)');
  assert.match(formParts(category, refsConfig).fields, /type: "autocomplete"/u);
});

test("refs inside line modules keep their field path for choices and hydration", () => {
  const childWithRef: EntityConfig = { slug: "request-items", label: "Request Items", singular: "Request Item", kind: "module", lineOf: "requests", fields: [{ name: "client_id", type: "ref", ref: "clients", optional: true, unique: false }] };
  const parentWithLine: EntityConfig = { ...parent, fields: [{ name: "items", type: "lines", sample: "request-items" }] };
  const nestedConfig: AppConfig = { name: "demo", port: 5000, entities: [parentWithLine, childWithRef] };
  const form = formParts(parentWithLine, nestedConfig);
  assert.deepEqual(form.referenceFields, [{ field: "items.client_id", name: "client_id" }]);
  assert.match(form.fields, /searchReference\("items.client_id"/u);
  assert.match(form.fields, /refOptions\["items.client_id"\]/u);
});
