import assert from "node:assert/strict";
import { test } from "node:test";
import { Kysely, MysqlDialect } from "kysely";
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
  assert.deepEqual(column.timestamp("planned_for", true).slice(0, 2), ["planned_for", "timestamp"]);
  assert.equal(column.timestamp("posted_at", true)[2], undefined);
  assert.deepEqual(column.password().slice(0, 2), ["password_hash", "varchar(255)"]);
  assert.deepEqual(column.reference("customer_uuid").slice(0, 2), ["customer_uuid", "char(8)"]);
  assert.equal(column.email("email", true, true)[2], undefined);
  assert.deepEqual(column.email("email", true, true)[3], { unique: true });
  assert.deepEqual(column.code("code")[3], { unique: true });
  assert.deepEqual(column.longText("notes", true, true)[3], { unique: true, hash: true });
  const parent = column.parent("requests");
  assert.equal(parent[0], "parent_id");
  assert.equal(parent[1], "integer");
  assert.deepEqual(parent[3], { index: true, parent: "requests" });
  assert.deepEqual(column.parent("request")[3], { index: true, parent: "requests" });
  assert.deepEqual(column.parent("person", "people")[3], { index: true, parent: "people" });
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

test("every column type is accepted by the database builder", () => {
  const db = new Kysely<never>({ dialect: new MysqlDialect({ pool: {} as never }) });
  const specs = [
    column.text("a"),
    column.email(),
    column.phone(),
    column.number("n"),
    column.date("d"),
    column.timestamp("t", true),
    column.longText("l"),
    column.select("s", ["x"]),
    column.password(),
    column.boolean("b"),
    column.reference("r"),
    column.code("code"),
    column.email("unique_email", true, true),
    column.longText("unique_notes", true, true),
    ...COMMON_COLUMNS,
  ];
  let table = db.schema.createTable("t").addColumn("id", "integer");
  for (const [name, type, build] of specs)
    table = table.addColumn(name, type as never, build ?? ((c) => c));
  assert.match(table.compile().sql, /decimal\(15, 2\)/);
});
