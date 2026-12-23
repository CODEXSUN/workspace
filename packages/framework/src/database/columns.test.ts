import assert from "node:assert/strict";
import { test } from "node:test";
import { column } from "./columns.ts";
import { COMMON_COLUMNS } from "./create-table.ts";
import { uid } from "./uid.ts";

test("column helpers give name and SQL type", () => {
  assert.deepEqual(column.text("code").slice(0, 2), ["code", "varchar(190)"]);
  assert.deepEqual(column.email().slice(0, 2), ["email", "varchar(190)"]);
  assert.deepEqual(column.select("status", ["open", "done"]).slice(0, 2), [
    "status",
    "varchar(32)",
  ]);
  assert.deepEqual(column.password().slice(0, 2), ["password_hash", "varchar(255)"]);
  assert.deepEqual(column.reference("customer_uuid").slice(0, 2), ["customer_uuid", "char(8)"]);
});

test("common columns are the fixed standard, in order", () => {
  assert.deepEqual(
    COMMON_COLUMNS.map(([name]) => name),
    ["is_active", "created_by", "updated_by", "created_at", "updated_at", "deleted_at"],
  );
});

test("uid is 8 letters or digits and does not repeat", () => {
  const ids = new Set(Array.from({ length: 2000 }, () => uid()));
  assert.equal(ids.size, 2000);
  for (const id of ids) assert.match(id, /^[0-9A-Za-z]{8}$/);
});
