import assert from "node:assert/strict";
import { test } from "node:test";
import { {{MODEL_NAME}}Schema } from "./{{ENTITY_SLUG}}.schema.ts";

test("{{ENTITY_SLUG}} schema accepts a valid record", () => {
  assert.equal({{MODEL_NAME}}Schema.safeParse({{SAMPLE_INPUT}}).success, true);
});

test("{{ENTITY_SLUG}} schema rejects an empty record", () => {
  assert.equal({{MODEL_NAME}}Schema.safeParse({}).success, false);
});
