import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("a generated list leaves the delete question to the shared dialog", () => {
  const stub = readFileSync(new URL("../stubs/module/list-page.stub", import.meta.url), "utf8");
  assert.match(stub, /onDelete=/u);
  assert.doesNotMatch(stub, /onForceDelete|window\.confirm/u);
  assert.match(stub, /\{\{CAMEL\}\}Api\.remove\(record\.uuid\)/u);
});
