import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import type { Actor } from "../contracts/index.ts";
import { HttpError } from "../http/errors.ts";
import { Service } from "./service.ts";

type Row = { id?: number; uuid: string; status: string; name: string; deleted_at: string | null };
const actor = { uuid: "aaaa1111", name: "client" } as unknown as Actor;

/** A service whose rows live in memory; it records the order of the steps. */
function setup(status: string, id = 2, reservedDefault = false) {
  const row: Row = { id, uuid: "bbbb2222", status, name: "old", deleted_at: null };
  const steps: string[] = [];
  const repo = {
    name: "files",
    lock: async () => { steps.push("lock"); return { ...row }; },
    update: async (_id: string, values: Partial<Row>) => { steps.push("write"); return Object.assign(row, values); },
    softDelete: async () => { steps.push("write"); return true; },
    restore: async () => { steps.push("write"); return row; },
  };
  class Guarded extends Service<never> {
    protected override async guardLocked(action: string, current: unknown, who: Actor) {
      steps.push(`guard ${action}`);
      assert.equal(who.uuid, actor.uuid);
      if ((current as Row).status === "sent") throw new HttpError(409, "conflict", "Already sent.");
    }
  }
  const service = new Guarded({ db: {}, repo, schema: z.object({ name: z.string() }), label: "File", behaviours: [], reservedDefault } as never);
  (service as unknown as { inTransaction: unknown }).inTransaction = (_actor: Actor, work: (...args: unknown[]) => unknown) =>
    work(repo, async () => { steps.push("log"); }, {});
  return { service, steps, row };
}

test("the guard runs after the lock and before the write", async () => {
  const { service, steps, row } = setup("open");
  await service.update(row.uuid, { name: "new" }, actor);
  assert.deepEqual(steps, ["lock", "guard update", "write", "log"]);
  assert.equal(row.name, "new");
});

test("reserved id 1 is refused by update, delete and restore before any guard or write", async () => {
  for (const action of ["update", "delete", "restore"] as const) {
    const { service, steps, row } = setup("open", 1, true);
    const run = action === "update" ? service.update(row.uuid, { name: "new" }, actor)
      : action === "delete" ? service.delete(row.uuid, actor) : service.restore(row.uuid, actor, "cccc3333");
    await assert.rejects(run, (error) => error instanceof HttpError && error.statusCode === 409 && error.message.includes("default row"));
    assert.deepEqual(steps, ["lock"]);
    assert.equal(row.name, "old");
  }
});

test("a refused update, delete or restore writes nothing", async () => {
  for (const action of ["update", "delete", "restore"] as const) {
    const { service, steps, row } = setup("sent");
    const run = action === "update" ? service.update(row.uuid, { name: "new" }, actor)
      : action === "delete" ? service.delete(row.uuid, actor) : service.restore(row.uuid, actor, "cccc3333");
    await assert.rejects(run, (error) => error instanceof HttpError && error.statusCode === 409);
    assert.deepEqual(steps, ["lock", `guard ${action}`]);
    assert.equal(row.name, "old");
  }
});
