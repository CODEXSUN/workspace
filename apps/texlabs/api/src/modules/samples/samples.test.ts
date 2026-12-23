import assert from "node:assert/strict";
import { test } from "node:test";
import { SampleSchema } from "./samples.schema.ts";

test("samples schema accepts a valid record", () => {
  assert.equal(SampleSchema.safeParse({ code: "Code 1", customer: "Customer 1", received_on: "2026-12-23", status: "received", notes: "" }).success, true);
});

test("samples schema rejects an empty record", () => {
  assert.equal(SampleSchema.safeParse({}).success, false);
});
