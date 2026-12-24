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
