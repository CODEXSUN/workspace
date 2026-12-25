import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createConnection } from "mysql2/promise";
import { defineSchema, field } from "@codexsun/contracts";
import type { BaseRecord } from "@codexsun/contracts";
import { test } from "node:test";
import { SYSTEM, defineModule, connectModuleReferences, lookupReference } from "../index.ts";
import { loadEnv } from "../env.ts";
import { createDatabase } from "../database/connection.ts";
import { column } from "../database/columns.ts";
import { addUniqueIndex, createTable, dropTable } from "../database/create-table.ts";

test("references validate targets, block used deletes and enforce a composite unique index", {
  skip: process.env.MIGRATION_TEST_DB !== "1",
}, async () => {
  const env = loadEnv();
  assert.match(env.DB_NAME, /_wt_.*_dev$/u, "Use a worktree database configuration");
  const database = `${env.DB_NAME.slice(0, 44)}_${randomBytes(5).toString("hex")}_test`;
  const admin = await createConnection({ host: env.DB_HOST, port: env.DB_PORT, user: env.DB_USER, password: env.DB_PASSWORD });
  await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4`);
  const db = createDatabase({ ...env, DB_NAME: database });
  const TargetSchema = defineSchema({ name: field.text("Name") });
  const SourceSchema = defineSchema({ target_id: field.reference("Target"), code: field.text("Code") });
  const targetModule = defineModule<BaseRecord & { name: string }>({ name: "ref-targets", table: "cx_ref_targets", label: "Target", schema: TargetSchema });
  const sourceModule = defineModule<BaseRecord & { target_id: string; code: string }>({
    name: "ref-sources", table: "cx_ref_sources", label: "Source", schema: SourceSchema,
    references: [{ field: "target_id", table: "cx_ref_targets", label: "Target", target: "ref-targets", title: "name" }],
  });
  connectModuleReferences([targetModule, sourceModule]);
  try {
    await createTable(db, "cx_ref_targets", [column.text("name")]);
    await createTable(db, "cx_ref_sources", [column.reference("target_id"), column.text("code")]);
    await addUniqueIndex(db, "cx_ref_sources", "uq_code_in_target", ["target_id", "code"]);
    const targets = targetModule.createService(db);
    const sources = sourceModule.createService(db);
    const target = await targets.create({ name: "North shop" }, SYSTEM);
    const many = [];
    for (let index = 0; index < 60; index += 1) many.push(await targets.create({ name: `Target ${String(index).padStart(2, "0")}` }, SYSTEM));
    await db.updateTable("cx_ref_targets").set({ is_active: false }).where("uuid", "=", many[58]!.uuid).execute();
    await targets.delete(many[59]!.uuid, SYSTEM);
    const lookup = sourceModule.references[0]!;
    const searchResults = await lookupReference(db, lookup, { search: "Target" });
    assert.equal(searchResults.length, 50);
    assert.deepEqual(searchResults.map((item) => item.label), [...searchResults.map((item) => item.label)].sort());
    const hydrated = await lookupReference(db, lookup, { ids: [many[51]!.uuid, many[58]!.uuid, many[59]!.uuid].join(",") });
    assert.deepEqual(new Set(hydrated.map((item) => item.value)), new Set([many[51]!.uuid, many[58]!.uuid, many[59]!.uuid]));
    await sources.create({ target_id: target.uuid, code: "A" }, SYSTEM);
    await assert.rejects(sources.create({ target_id: "missing1", code: "B" }, SYSTEM), (error: { statusCode?: number }) => error.statusCode === 422);
    await assert.rejects(sources.create({ target_id: target.uuid, code: "A" }, SYSTEM), (error: { statusCode?: number; message?: string }) => error.statusCode === 409 && /already used in this target/u.test(error.message ?? ""));
    await assert.rejects(targets.delete(target.uuid, SYSTEM), (error: { statusCode?: number; message?: string }) => error.statusCode === 409 && /1 source record still use it/u.test(error.message ?? ""));
    const deleted = await targets.create({ name: "Deleted shop" }, SYSTEM);
    await targets.delete(deleted.uuid, SYSTEM);
    await assert.rejects(sources.create({ target_id: deleted.uuid, code: "C" }, SYSTEM), (error: { statusCode?: number }) => error.statusCode === 422);
  } finally {
    await dropTable(db, "cx_ref_sources");
    await dropTable(db, "cx_ref_targets");
    await db.destroy();
    await admin.query(`DROP DATABASE \`${database}\``);
    await admin.end();
  }
});
