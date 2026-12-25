import assert from "node:assert/strict";
import { test } from "node:test";
import { compareTableShapes, type TableShape } from "./compare.ts";

const expected: TableShape[] = [
  {
    name: "tl_clients",
    kind: "BASE TABLE",
    columns: {
      id: { type: "int(11)", nullable: false, defaultValue: null },
      name: { type: "varchar(120)", nullable: false, defaultValue: null },
      status: { type: "varchar(20)", nullable: false, defaultValue: "active" },
    },
    indexes: {
      PRIMARY: { unique: true, columns: ["id"] },
      uq_clients_name: { unique: true, columns: ["name"] },
    },
  },
];

test("schema compare reports missing columns, type, null/default, indexes, and extra tables", () => {
  const actual: TableShape[] = [
    {
      name: "tl_clients",
      kind: "BASE TABLE",
      columns: {
        id: { type: "int(11)", nullable: false, defaultValue: null },
        name: { type: "text", nullable: true, defaultValue: null },
      },
      indexes: { PRIMARY: { unique: true, columns: ["id"] } },
    },
    {
      name: "demo_leftover",
      kind: "BASE TABLE",
      columns: {},
      indexes: {},
    },
  ];
  assert.deepEqual(compareTableShapes(expected, actual), [
    "Column differs: tl_clients.name (type expected varchar(120), found text; null expected NO, found YES)",
    "Missing column: tl_clients.status",
    "Missing index: tl_clients.uq_clients_name",
    "Extra table: demo_leftover",
  ]);
});

test("schema compare can allow intentional app tables from cx.app.json", () => {
  const actual: TableShape[] = [
    ...expected,
    { name: "demo_leftover", kind: "BASE TABLE", columns: {}, indexes: {} },
  ];
  assert.deepEqual(compareTableShapes(expected, actual, ["demo_leftover"]), []);
});

test("schema compare reports default and index differences", () => {
  const base = expected[0];
  assert.ok(base);
  const changed: TableShape[] = [
    {
      ...base,
      columns: {
        ...base.columns,
        status: { type: "varchar(20)", nullable: false, defaultValue: "pending" },
      },
      indexes: { PRIMARY: { unique: true, columns: ["id"] } },
    },
  ];
  assert.deepEqual(compareTableShapes(expected, changed), [
    'Column differs: tl_clients.status (default expected "active", found "pending")',
    "Missing index: tl_clients.uq_clients_name",
  ]);
});
