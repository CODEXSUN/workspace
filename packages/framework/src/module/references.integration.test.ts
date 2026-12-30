import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createConnection } from "mysql2/promise";
import { defineSchema, field } from "@codexsun/contracts";
import type { BaseRecord } from "@codexsun/contracts";
import { test } from "node:test";
import { SYSTEM, defineModule, connectModuleReferences, lookupReference } from "../index.ts";
import { loadEnv } from "../env.ts";
import { createDatabase } from "../database/connection.ts";
import type { IActivityLog } from "../contracts/index.ts";
import { column } from "../database/columns.ts";
import { addUniqueIndex, createTable, dropTable } from "../database/create-table.ts";

test("references validate targets, block used deletes and enforce a composite unique index", {
  skip: process.env.MIGRATION_TEST_DB !== "1",
}, async () => {
  const env = loadEnv();
  assert.match(env.DB_NAME, /_wt_.*_dev$/u, "Use a worktree database configuration");
  const database = `${env.DB_NAME.slice(0, 44)}_${randomBytes(5).toString("hex")}_test`;
  const admin = await createConnection({
    host: env.DB_HOST,
    port: env.DB_PORT,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
  });
  await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4`);
  const db = createDatabase({ ...env, DB_NAME: database });
  const TargetSchema = defineSchema({ name: field.text("Name") });
  const SourceSchema = defineSchema({
    target_id: field.reference("Target"),
    code: field.text("Code"),
  });
  const targetModule = defineModule<BaseRecord & { name: string }>({
    name: "ref-targets",
    table: "cx_ref_targets",
    label: "Target",
    schema: TargetSchema,
  });
  const sourceModule = defineModule<BaseRecord & { target_id: string; code: string }>({
    name: "ref-sources",
    table: "cx_ref_sources",
    label: "Source",
    schema: SourceSchema,
    references: [
      {
        field: "target_id",
        table: "cx_ref_targets",
        label: "Target",
        target: "ref-targets",
        title: "name",
      },
    ],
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
    for (let index = 0; index < 60; index += 1)
      many.push(await targets.create({ name: `Target ${String(index).padStart(2, "0")}` }, SYSTEM));
    await db
      .updateTable("cx_ref_targets")
      .set({ is_active: false })
      .where("uuid", "=", many[58]!.uuid)
      .execute();
    await targets.delete(many[59]!.uuid, SYSTEM);
    const lookup = sourceModule.references[0]!;
    const searchResults = await lookupReference(db, lookup, { search: "Target" });
    assert.equal(searchResults.length, 50);
    assert.deepEqual(
      searchResults.map((item) => item.label),
      [...searchResults.map((item) => item.label)].sort(),
    );
    const hydrated = await lookupReference(db, lookup, {
      ids: [many[51]!.uuid, many[58]!.uuid, many[59]!.uuid].join(","),
    });
    assert.deepEqual(
      new Set(hydrated.map((item) => item.value)),
      new Set([many[51]!.uuid, many[58]!.uuid, many[59]!.uuid]),
    );
    await sources.create({ target_id: target.uuid, code: "A" }, SYSTEM);
    await assert.rejects(
      sources.create({ target_id: "missing1", code: "B" }, SYSTEM),
      (error: { statusCode?: number }) => error.statusCode === 422,
    );
    await assert.rejects(
      sources.create({ target_id: target.uuid, code: "A" }, SYSTEM),
      (error: { statusCode?: number; message?: string }) =>
        error.statusCode === 409 && /already used in this target/u.test(error.message ?? ""),
    );
    await assert.rejects(
      targets.delete(target.uuid, SYSTEM),
      (error: { statusCode?: number; message?: string }) =>
        error.statusCode === 409 && /1 source record still use it/u.test(error.message ?? ""),
    );
    const deleted = await targets.create({ name: "Deleted shop" }, SYSTEM);
    await targets.delete(deleted.uuid, SYSTEM);
    await assert.rejects(
      sources.create({ target_id: deleted.uuid, code: "C" }, SYSTEM),
      (error: { statusCode?: number }) => error.statusCode === 422,
    );
  } finally {
    await dropTable(db, "cx_ref_sources");
    await dropTable(db, "cx_ref_targets");
    await db.destroy();
    await admin.query(`DROP DATABASE \`${database}\``);
    await admin.end();
  }
});

test("when-unused deletes count every user and serialize against a new reference", {
  skip: process.env.MIGRATION_TEST_DB !== "1",
}, async () => {
  const env = loadEnv();
  assert.match(env.DB_NAME, /_wt_.*_dev$/u, "Use a worktree database configuration");
  const database = `${env.DB_NAME.slice(0, 44)}_${randomBytes(5).toString("hex")}_test`;
  const admin = await createConnection({
    host: env.DB_HOST,
    port: env.DB_PORT,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
  });
  await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4`);
  const db1 = createDatabase({ ...env, DB_NAME: database });
  const db2 = createDatabase({ ...env, DB_NAME: database });
  const snapshots: Array<Record<string, unknown>> = [];
  const activity: IActivityLog = {
    record: async (_db, entry) => {
      if (entry.action === "delete") snapshots.push(entry.before as Record<string, unknown>);
    },
    history: async () => [],
    snapshot: async () => undefined,
  };
  const TargetSchema = defineSchema({ code: field.text("Code"), name: field.text("Name") });
  const SourceSchema = defineSchema({ target_id: field.reference("Target") });
  const targetsModule = defineModule<BaseRecord & { code: string; name: string }>({
    name: "hard-targets",
    table: "cx_hard_targets",
    label: "Target",
    schema: TargetSchema,
    delete: "when-unused",
  });
  const sourcesModule = defineModule<BaseRecord & { target_id: string }>({
    name: "hard-sources",
    table: "cx_hard_sources",
    label: "Source",
    schema: SourceSchema,
    delete: "when-unused",
    references: [
      {
        field: "target_id",
        table: "cx_hard_targets",
        label: "Target",
        target: "hard-targets",
        title: "name",
      },
    ],
  });
  connectModuleReferences([targetsModule, sourcesModule]);
  try {
    await createTable(db1, "cx_hard_targets", [column.text("code"), column.text("name")]);
    await createTable(db1, "cx_hard_sources", [column.reference("target_id")]);
    await addUniqueIndex(db1, "cx_hard_targets", "uq_hard_target_code", ["code"]);
    const targets1 = targetsModule.createService(db1, activity);
    const sources1 = sourcesModule.createService(db1, activity);
    const targets2 = targetsModule.createService(db2, activity);
    const sources2 = sourcesModule.createService(db2, activity);

    const held = await targets1.create({ code: "USED", name: "Used" }, SYSTEM);
    const firstUser = await sources1.create({ target_id: held.uuid }, SYSTEM);
    const inactiveDeletedUser = await sources1.create({ target_id: held.uuid }, SYSTEM);
    await db1
      .updateTable("cx_hard_sources")
      .set({ is_active: false, deleted_at: new Date() })
      .where("uuid", "=", inactiveDeletedUser.uuid)
      .execute();
    await assert.rejects(
      targets1.delete(held.uuid, SYSTEM),
      (error: {
        statusCode?: number;
        kind?: string;
        details?: { usages?: Array<{ label: string; count: number }> };
      }) =>
        error.statusCode === 409 &&
        error.kind === "record-in-use" &&
        error.details?.usages?.[0]?.label === "Sources" &&
        error.details.usages[0].count === 2,
    );
    await sources1.delete(firstUser.uuid, SYSTEM);
    assert.ok(await targets1.get(held.uuid, SYSTEM));

    const free = await targets1.create({ code: "FREE", name: "Free" }, SYSTEM);
    await targets1.delete(free.uuid, SYSTEM);
    await assert.rejects(
      targets1.get(free.uuid, SYSTEM),
      (error: { statusCode?: number }) => error.statusCode === 404,
    );
    const reused = await targets1.create({ code: "FREE", name: "Reused" }, SYSTEM);
    assert.equal(reused.code, "FREE");
    assert.ok(snapshots.some((before) => before.code === "FREE" && before.name === "Free"));

    const raced = await targets1.create({ code: "RACE", name: "Race" }, SYSTEM);
    const outcomes = await Promise.allSettled([
      targets1.delete(raced.uuid, SYSTEM),
      sources2.create({ target_id: raced.uuid }, SYSTEM),
    ]);
    const [deletion, creation] = outcomes;
    assert.ok(deletion && creation);
    if (deletion.status === "fulfilled") {
      assert.equal(creation.status, "rejected");
      assert.equal((creation.reason as { statusCode?: number }).statusCode, 422);
      await assert.rejects(
        targets2.get(raced.uuid, SYSTEM),
        (error: { statusCode?: number }) => error.statusCode === 404,
      );
    } else {
      assert.equal((deletion.reason as { kind?: string }).kind, "record-in-use");
      assert.equal(creation.status, "fulfilled");
      assert.ok(await targets2.get(raced.uuid, SYSTEM));
    }
  } finally {
    await dropTable(db1, "cx_hard_sources");
    await dropTable(db1, "cx_hard_targets");
    await db1.destroy();
    await db2.destroy();
    await admin.query(`DROP DATABASE \`${database}\``);
    await admin.end();
  }
});
