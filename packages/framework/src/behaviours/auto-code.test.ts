import assert from "node:assert/strict";
import { test } from "node:test";
import { formatCode } from "./auto-code.ts";

test("generated codes use four digit counters and yearly prefixes", () => {
  assert.equal(formatCode("CL", 1), "CL-0001");
  assert.equal(formatCode("CL", 20), "CL-0020");
  assert.equal(formatCode("CRN", 1, 2026), "CRN-2026-0001");
  assert.equal(formatCode("CRN", 1001, 2026, "{prefix}{yy}-{n}"), "CRN26-1001");
});
