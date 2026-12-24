import assert from "node:assert/strict";
import { test } from "node:test";
import type { AppConfig, EntityConfig } from "./core/types.ts";
import { formParts, lineParts, publicService } from "./module-lines.ts";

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
