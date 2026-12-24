import assert from "node:assert/strict";
import { test } from "node:test";
import type { Database, ReferenceDataSet } from "@codexsun/framework";
import { applyReferenceData } from "./reference.ts";

type Row = Record<string, unknown>;

/** A transactional store for the query operations used by the reference loader. */
function referenceStore() {
  let tables: Record<string, Row[]> = { cx_migrations: [], methods: [], steps: [] };
  const db = {
    transaction: () => ({
      execute: async (work: (trx: unknown) => Promise<unknown>) => {
        const draft = structuredClone(tables);
        const trx = {
          isTransaction: true,
          selectFrom: (table: string) => {
            let predicate = (_row: Row) => true;
            const query = {
              select: () => query,
              where: (key: string, op: string, value: unknown) => {
                predicate = (row) =>
                  op === "in" ? (value as unknown[]).includes(row[key]) : row[key] === value;
                return query;
              },
              limit: () => query,
              executeTakeFirst: async () => draft[table]?.find(predicate),
              executeTakeFirstOrThrow: async () => {
                const row = draft[table]?.find(predicate);
                if (!row) throw new Error("Missing row");
                return row;
              },
            };
            return query;
          },
          deleteFrom: (table: string) => ({
            where: (key: string, _op: string, value: unknown) => ({
              execute: async () => {
                draft[table] = draft[table].filter((row) => row[key] !== value);
              },
            }),
          }),
          insertInto: (table: string) => ({
            values: (values: Row) => {
              let ignore = false;
              const execute = async () => {
                if (table === "steps" && values.fail) throw new Error("Invalid step");
                const rows = draft[table];
                if (ignore && rows.some((row) => row.code === values.code))
                  return { numInsertedOrUpdatedRows: 0n };
                rows.push({ id: rows.length + 1, ...values });
                return { numInsertedOrUpdatedRows: 1n };
              };
              return {
                ignore: () => {
                  ignore = true;
                  return { executeTakeFirstOrThrow: execute };
                },
                executeTakeFirstOrThrow: execute,
                execute,
              };
            },
          }),
        };
        const result = await work(trx);
        tables = draft;
        return result;
      },
    }),
  };
  return { db: db as unknown as Database, tables: () => tables };
}

const set: ReferenceDataSet = {
  name: "methods",
  version: "1",
  table: "methods",
  key: "code",
  lines: { table: "steps", field: "parent_id", key: "steps" },
  rows: [{ code: "A", label: "Original", steps: [{ label: "First" }, { label: "Second" }] }],
};

test("reference lines are inserted in order and reruns leave edited records alone", async () => {
  const store = referenceStore();
  assert.deepEqual(await applyReferenceData(store.db, [set]), ["reference_methods_1"]);
  const tables = store.tables();
  assert.equal(tables.methods[0].steps, undefined);
  assert.deepEqual(
    tables.steps.map(({ parent_id, position, label }) => ({ parent_id, position, label })),
    [
      { parent_id: 1, position: 0, label: "First" },
      { parent_id: 1, position: 1, label: "Second" },
    ],
  );
  tables.methods[0].label = "Edited";
  tables.steps[0].label = "Edited step";
  assert.deepEqual(await applyReferenceData(store.db, [set]), []);
  assert.deepEqual(await applyReferenceData(store.db, [{ ...set, version: "2" }]), [
    "reference_methods_2",
  ]);
  assert.equal(store.tables().methods[0].label, "Edited");
  assert.equal(store.tables().steps[0].label, "Edited step");
  assert.equal(store.tables().steps.length, 2);
});

test("a failing reference line rolls back parents, lines and ledger", async () => {
  const store = referenceStore();
  await assert.rejects(
    applyReferenceData(store.db, [
      {
        ...set,
        rows: [{ code: "A", steps: [{ label: "First" }, { fail: true }] }],
      },
    ]),
    /Invalid step/,
  );
  assert.deepEqual(store.tables(), { cx_migrations: [], methods: [], steps: [] });
});

test("reference loading joins an existing transaction", async () => {
  const store = referenceStore();
  await assert.rejects(
    store.db.transaction().execute(async (trx) => {
      assert.deepEqual(await applyReferenceData(trx, [set]), ["reference_methods_1"]);
      throw new Error("Outer rollback");
    }),
    /Outer rollback/,
  );
  assert.deepEqual(store.tables(), { cx_migrations: [], methods: [], steps: [] });
});
