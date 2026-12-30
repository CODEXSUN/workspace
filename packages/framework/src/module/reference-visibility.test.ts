import assert from "node:assert/strict";
import { test } from "node:test";
import { permission } from "@codexsun/contracts";
import type { FastifyRequest } from "fastify";
import type { Database } from "../database/connection.ts";
import { HttpError } from "../http/errors.ts";
import {
  lookupReference,
  type ModuleReference,
  referenceLookupPreHandlers,
} from "./define-module.ts";

const reference: ModuleReference = {
  field: "group_id",
  table: "items",
  target: "items",
  label: "Item",
  title: "name",
  trail: [
    { field: "group_id", table: "groups", target: "groups", title: "name" },
    { field: "region_id", table: "regions", target: "regions", title: "name" },
  ],
};

test("reference lookup checks direct and every ancestor view permission", async () => {
  const checks: string[] = [];
  const ctx = {
    firmScopedTables: new Set(["items", "regions"]),
    can(key: string, options?: { firmScoped?: boolean }) {
      checks.push(`${key}:${options?.firmScoped === true}`);
      return async () => {
        if (key === permission("regions", "view")) {
          throw new HttpError(403, "forbidden", "Not allowed");
        }
      };
    },
  };
  const handlers = referenceLookupPreHandlers(ctx, reference);
  assert.equal(handlers.length, 3);
  const direct = handlers[0];
  const group = handlers[1];
  const region = handlers[2];
  await direct({} as FastifyRequest);
  await group({} as FastifyRequest);
  await assert.rejects(region({} as FastifyRequest), { statusCode: 403 });
  assert.deepEqual(checks, [
    `${permission("items", "view")}:true`,
    `${permission("groups", "view")}:false`,
    `${permission("regions", "view")}:true`,
  ]);
});

test("reference lookup applies each table's firm scope through mixed ancestry", async () => {
  const data: Record<string, Array<Record<string, unknown>>> = {
    items: [
      { uuid: "item0001", name: "Item One", group_id: "group001", firm_id: 7 },
      { uuid: "item0002", name: "Item Two", group_id: "group002", firm_id: 7 },
      { uuid: "item0003", name: "Other Firm", group_id: "group003", firm_id: 9 },
    ],
    groups: [
      { uuid: "group001", name: "Group One", region_id: "region01" },
      { uuid: "group002", name: "Group Two", region_id: "region02" },
    ],
    regions: [
      { uuid: "region01", name: "Firm Seven Region", firm_id: 7 },
      { uuid: "region02", name: "Firm Nine Secret", firm_id: 9 },
    ],
  };
  const tableName = (physical: string) => Object.keys(data).find((name) => physical.endsWith(name));
  const db = {
    selectFrom(physical: string) {
      const name = tableName(physical);
      assert.ok(name, `unexpected table ${physical}`);
      let rows = [...data[name]];
      const builder = {
        select() {
          return builder;
        },
        where(field: string, operator: string, value: unknown) {
          rows = rows.filter((row) =>
            operator === "in" ? (value as unknown[]).includes(row[field]) : row[field] === value,
          );
          return builder;
        },
        orderBy() {
          return builder;
        },
        async execute() {
          return rows;
        },
      };
      return builder;
    },
  } as unknown as Database;
  const rows = await lookupReference(
    db,
    reference,
    { ids: "item0001,item0002,item0003" },
    { firmId: 7, firmScopedTables: new Set(["items", "regions"]) },
  );
  assert.deepEqual(rows, [
    { value: "item0001", label: "Item One / Group One / Firm Seven Region" },
    { value: "item0002", label: "Item Two / Group Two" },
  ]);
  assert.equal(
    rows.some((row) => row.label.includes("Firm Nine Secret")),
    false,
  );
});
