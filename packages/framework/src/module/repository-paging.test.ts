import assert from "node:assert/strict";
import test from "node:test";
import { DummyDriver, Kysely, MysqlAdapter, MysqlIntrospector, MysqlQueryCompiler, type CompiledQuery } from "kysely";
import { Repository } from "./repository.ts";
import type { BaseRecord } from "@codexsun/contracts";

test("reserved defaults use the same deterministic ordering on every page", async () => {
  const queries: string[] = [];
  class Driver extends DummyDriver {
    override async acquireConnection() {
      return {
        async executeQuery<R>(query: CompiledQuery) {
          queries.push(query.sql);
          return { rows: (query.sql.includes("count(*)") ? [{ total: 1200 }] : []) as R[] };
        },
        async *streamQuery<R>(): AsyncGenerator<{ rows: R[] }> { throw new Error("unused"); },
      };
    }
  }
  const db = new Kysely<Record<string, Record<string, unknown>>>({ dialect: {
    createDriver: () => new Driver(), createAdapter: () => new MysqlAdapter(),
    createQueryCompiler: () => new MysqlQueryCompiler(), createIntrospector: db => new MysqlIntrospector(db),
  } });
  try {
    const repo = new Repository<BaseRecord>(db, "pincode", ["name"]);
    for (const page of [1, 2, 12]) await repo.list({ page, per_page: 100, sort: "name", order: "desc", numeric_sort: true, reserved_default: true });
    const selects = queries.filter(sql => !sql.includes("count(*)"));
    assert.equal(selects.length, 3);
    for (const sql of selects) assert.match(sql, /order by CASE WHEN uuid = 'default1' THEN 0 ELSE 1 END asc, CAST\(name AS UNSIGNED\) desc, `id` asc limit/u);
  } finally { await db.destroy(); }
});
