import assert from "node:assert/strict";
import { test } from "node:test";
import { type BaseRecord, defineSchema, field } from "@codexsun/contracts";
import { connectModuleReferences, defineModule } from "./define-module.ts";

const TestSchema = defineSchema({ tick: field.boolean() });
const SampleSchema = defineSchema({
  sample_type: field.text("Sample type"),
  tests: field.lines(TestSchema),
});
const RequestSchema = defineSchema({
  title: field.text("Title"),
  samples: field.lines(SampleSchema),
});
type TestRow = BaseRecord & { tick: boolean };
type SampleRow = BaseRecord & { sample_type: string; tests: TestRow[] };
type RequestRow = BaseRecord & { title: string; samples: SampleRow[] };

test("line modules have no permissions and mount under the parent field", () => {
  const tests = defineModule<TestRow>({
    name: "request-tests",
    table: "request_tests",
    label: "Test",
    schema: TestSchema,
    lineOf: "request-samples",
  });
  const samples = defineModule<SampleRow>({
    name: "request-samples",
    table: "request_samples",
    label: "Sample",
    schema: SampleSchema,
    lineOf: "requests",
  });
  const requests = defineModule<RequestRow>({
    name: "requests",
    table: "requests",
    label: "Request",
    schema: RequestSchema,
    lines: [{ field: "samples", module: samples, lines: [{ field: "tests", module: tests }] }],
  });
  assert.deepEqual(tests.permissions, []);
  assert.deepEqual(samples.permissions, []);
  assert.equal(samples.lineOf, "requests");
  assert.equal(requests.lines[0]?.field, "samples");
  assert.equal(requests.lines[0]?.lines?.[0]?.field, "tests");
  assert.doesNotThrow(() => samples.register({} as never, {} as never));
});

test("one reference map includes every declared line-table user and explicit delete policy", () => {
  const target = defineModule<BaseRecord & { name: string }>({
    name: "targets",
    table: "targets",
    label: "Target",
    schema: defineSchema({ name: field.text("Name") }),
    delete: "when-unused",
  });
  const child = defineModule<BaseRecord & { target_id: string }>({
    name: "request-lines",
    table: "request_lines",
    label: "Request line",
    schema: defineSchema({ target_id: field.reference("Target") }),
    lineOf: "request-samples",
    references: [
      { field: "target_id", table: "targets", label: "Target", target: "targets", title: "name" },
    ],
  });
  const parent = defineModule<RequestRow>({
    name: "requests",
    table: "requests",
    label: "Request",
    schema: RequestSchema,
    lines: [
      {
        field: "samples",
        module: defineModule<SampleRow>({
          name: "request-samples",
          table: "request_samples",
          label: "Sample",
          schema: SampleSchema,
          lineOf: "requests",
          lines: [{ field: "tests", module: child }],
        }),
      },
    ],
  });

  const map = connectModuleReferences([target, parent]);

  assert.equal(target.deletePolicy, "when-unused");
  assert.equal(target.incomingReferencesProven, true);
  assert.deepEqual(map.get("targets"), [
    { field: "target_id", table: "request_lines", label: "Request line" },
  ]);
  assert.deepEqual(target.incomingReferences, map.get("targets"));
});

test("an unresolved declared reference makes delete-usage proof incomplete", () => {
  const source = defineModule<BaseRecord & { target_id: string }>({
    name: "source",
    table: "sources",
    label: "Source",
    schema: defineSchema({ target_id: field.reference("Target") }),
    references: [
      { field: "target_id", table: "targets", label: "Target", target: "missing", title: "name" },
    ],
  });
  const target = defineModule<BaseRecord & { name: string }>({
    name: "targets",
    table: "targets",
    label: "Target",
    schema: defineSchema({ name: field.text("Name") }),
    delete: "when-unused",
  });
  connectModuleReferences([target, source]);
  assert.equal(target.incomingReferencesProven, false);
});

test("an unresolved reference only blocks deletion of its target table", () => {
  const known = defineModule<BaseRecord & { name: string }>({
    name: "known-target",
    table: "known_targets",
    label: "Known target",
    schema: defineSchema({ name: field.text("Name") }),
    delete: "when-unused",
  });
  const unknownSource = defineModule<BaseRecord & { target_id: string }>({
    name: "unknown-source",
    table: "unknown_sources",
    label: "Unknown source",
    schema: defineSchema({ target_id: field.reference("Target") }),
    references: [
      {
        field: "target_id",
        table: "other_targets",
        label: "Target",
        target: "missing",
        title: "name",
      },
    ],
  });
  connectModuleReferences([known, unknownSource]);
  assert.equal(known.incomingReferencesProven, true);
  assert.equal(known.incomingReferences.length, 0);
});

test("a flattened reference field cannot be proven by a single physical column", () => {
  const target = defineModule<BaseRecord & { name: string }>({
    name: "targets",
    table: "targets",
    label: "Target",
    schema: defineSchema({ name: field.text("Name") }),
    delete: "when-unused",
  });
  const source = defineModule<BaseRecord & { target_id: string }>({
    name: "source",
    table: "sources",
    label: "Source",
    schema: defineSchema({ target_id: field.reference("Target") }),
    references: [
      {
        field: "lines.target_id",
        table: "targets",
        label: "Target",
        target: "targets",
        title: "name",
      },
    ],
  });
  connectModuleReferences([target, source]);
  assert.equal(target.incomingReferencesProven, false);
});
