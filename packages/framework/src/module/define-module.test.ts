import assert from "node:assert/strict";
import { test } from "node:test";
import { type BaseRecord, defineSchema, field } from "@codexsun/contracts";
import { defineModule } from "./define-module.ts";

const TestSchema = defineSchema({ tick: field.boolean() });
const SampleSchema = defineSchema({ sample_type: field.text("Sample type"), tests: field.lines(TestSchema) });
const RequestSchema = defineSchema({ title: field.text("Title"), samples: field.lines(SampleSchema) });
type TestRow = BaseRecord & { tick: boolean };
type SampleRow = BaseRecord & { sample_type: string; tests: TestRow[] };
type RequestRow = BaseRecord & { title: string; samples: SampleRow[] };

test("line modules have no permissions and mount under the parent field", () => {
  const tests = defineModule<TestRow>({ name: "request-tests", table: "request_tests", label: "Test", schema: TestSchema, lineOf: "request-samples" });
  const samples = defineModule<SampleRow>({ name: "request-samples", table: "request_samples", label: "Sample", schema: SampleSchema, lineOf: "requests" });
  const requests = defineModule<RequestRow>({
    name: "requests", table: "requests", label: "Request", schema: RequestSchema,
    lines: [{ field: "samples", module: samples, lines: [{ field: "tests", module: tests }] }],
  });
  assert.deepEqual(tests.permissions, []);
  assert.deepEqual(samples.permissions, []);
  assert.equal(samples.lineOf, "requests");
  assert.equal(requests.lines[0]?.field, "samples");
  assert.equal(requests.lines[0]?.lines?.[0]?.field, "tests");
  assert.doesNotThrow(() => samples.register({} as never, {} as never));
});
