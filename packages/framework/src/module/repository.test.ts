import assert from "node:assert/strict";
import { test } from "node:test";
import type { BaseRecord } from "@codexsun/contracts";
import type { MigrationDb } from "../database/connection.ts";
import { Repository } from "./repository.ts";

type Holiday = BaseRecord & { holiday_date: string };

test("restore reports the conflicting unique value as a 409", async () => {
  const duplicate = Object.assign(
    new Error("Duplicate entry '2027-01-01' for key 'uq_holiday_date'"),
    { code: "ER_DUP_ENTRY" },
  );
  const db = {
    updateTable: () => ({
      set: () => ({
        where: () => ({ execute: async () => Promise.reject(duplicate) }),
      }),
    }),
    selectFrom: () => ({
      selectAll: () => ({
        where: () => ({ executeTakeFirst: async () => ({ holiday_date: "2027-01-01" }) }),
      }),
    }),
  } as unknown as MigrationDb;
  const repository = new Repository<Holiday>(db, "holidays");

  await assert.rejects(
    repository.restore("old-row", {}, { uuid: "admin", name: "Admin", role: "admin" }),
    (error: unknown) => {
      assert.equal((error as { statusCode: number }).statusCode, 409);
      assert.equal(
        (error as Error).message,
        "Holiday Date 2027-01-01 is already used by another record.",
      );
      return true;
    },
  );
});

test("generated unique columns are never written back or returned", async () => {
  let written: Record<string, unknown> = {};
  const row = {
    id: 1,
    uuid: "row-1",
    code: "C-1",
    code_live: "C-1",
    go_live: "2027-01-01",
    is_active: 1,
    deleted_at: null,
  };
  const db = {
    updateTable: () => ({
      set: (values: Record<string, unknown>) => {
        written = values;
        return { where: () => ({ execute: async () => [] }) };
      },
    }),
    selectFrom: () => ({
      selectAll: () => ({
        where: () => ({ where: () => ({ executeTakeFirst: async () => row }) }),
      }),
    }),
  } as unknown as MigrationDb;
  const repository = new Repository<BaseRecord>(db, "clients");

  const restored = (await repository.restore(
    "row-1",
    { code: "C-1", code_live: "C-1", code_unique_digest: "x", go_live: "2027-01-01" },
    { uuid: "admin", name: "Admin", role: "admin" },
  )) as unknown as Record<string, unknown>;

  assert.equal(written.code, "C-1");
  assert.equal(written.go_live, "2027-01-01", "a normal field that ends in _live stays");
  assert.ok(!("code_live" in written) && !("code_unique_digest" in written));
  assert.equal(restored.code, "C-1");
  assert.ok(!("code_live" in restored));
});
