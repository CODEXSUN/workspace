import assert from "node:assert/strict";
import { test } from "node:test";
import { isVersionConflict } from "./service.ts";

test("changing lines without the opened version is a conflict", () => {
  assert.equal(isVersionConflict(true, "", "v1"), true);
});

test("changing other fields (status, suspend) needs no version", () => {
  assert.equal(isVersionConflict(false, "", "v1"), false);
});

test("a sent version is checked, with or without lines", () => {
  assert.equal(isVersionConflict(false, "v0", "v1"), true);
  assert.equal(isVersionConflict(true, "v0", "v1"), true);
  assert.equal(isVersionConflict(true, "v1", "v1"), false);
});
