import assert from "node:assert/strict";
import { test } from "node:test";
import { column } from "./columns.ts";

test("reference stays optional by default, so finished migrations build the same table", () => {
  assert.equal(column.reference("client_uuid")[2], undefined);
  assert.equal(column.reference("shop_id", true)[2], undefined);
  assert.notEqual(column.reference("shop_id", false)[2], undefined);
});
