import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, rmdir, utimes, writeFile } from "node:fs/promises";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { deflateSync } from "node:zlib";
import { type BaseRecord, defineSchema, field } from "@codexsun/contracts";
import {
  type Actor,
  cleanPrivateFiles,
  column,
  createDatabase,
  createTable,
  defineModule,
  deleteFilesOf,
  HttpError,
  lockFiles,
  registerErrorHandler,
  registerFileMultipart,
  runMigrations,
  setDeleteDate,
  sql,
} from "@codexsun/framework";
import Fastify from "fastify";
import { activityLog } from "../activity/log.ts";
import { platformMigrations } from "../index.ts";

// Generate a small transparent PNG with a private location text chunk.
function png() {
  const crc = (b: Buffer) => {
    let n = 0xffffffff;
    for (const byte of b) {
      n ^= byte;
      for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
    }
    return (n ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4),
      sum = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("tEXt", Buffer.from("GPS\0private-location")),
    chunk("IDAT", deflateSync(Buffer.alloc(18))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
async function smokeApp(
  name: "tconnect" | "texlabs",
  admin: NonNullable<ReturnType<typeof createDatabase>>,
  dbPort: number,
  dir: string,
) {
  const database = "private_files_" + name + "_test";
  await sql`CREATE DATABASE ${sql.id(database)} CHARACTER SET utf8mb4`.execute(admin);
  const port = await freePort();
  const root = fileURLToPath(new URL("../../../../", import.meta.url));
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    TEMP: process.env.TEMP,
    APP_NAME: name,
    NODE_ENV: "test",
    HOST: "127.0.0.1",
    PORT: String(port),
    LOG_LEVEL: "silent",
    DB_HOST: "127.0.0.1",
    DB_PORT: String(dbPort),
    DB_USER: "root",
    DB_PASSWORD: "",
    DB_NAME: database,
    DB_PREFIX: name === "tconnect" ? "tc_" : "tl_",
    DOTENV_CONFIG_PATH: join(dir, "no-env-file"),
  };
  const child = spawn(process.execPath, ["api/src/server.ts"], {
    cwd: join(root, "apps", name),
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => {
    output = (output + chunk.toString()).slice(-8000);
  });
  child.stderr.on("data", (chunk: Buffer) => {
    output = (output + chunk.toString()).slice(-8000);
  });
  try {
    for (let i = 0; i < 300; i++) {
      if (child.exitCode !== null) throw new Error(`${name} exited: ${output}`);
      try {
        const response = await fetch(`http://127.0.0.1:${port}/api/health`);
        if (response.ok && ((await response.json()) as { status: string }).status === "ok") return;
      } catch {}
      await delay(100);
    }
    throw new Error(`${name} did not start: ${output}`);
  } finally {
    if (child.exitCode === null) {
      const ended = new Promise<void>((ok) => child.once("exit", () => ok()));
      child.kill();
      await ended;
    }
  }
}
async function freePort() {
  const server = createServer();
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No port.");
  await new Promise<void>((ok) => server.close(() => ok()));
  return address.port;
}
async function reachable(port: number) {
  return new Promise<boolean>((ok) => {
    const socket = connect(port, "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      ok(true);
    });
    socket.once("error", () => ok(false));
  });
}

test("private files on records and lines in an isolated MariaDB instance", {
  skip:
    !process.env.MARIADB_BIN &&
    "Set MARIADB_BIN to a MariaDB bin directory to run the isolated integration test.",
  timeout: 180_000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), "codexsun-files-test-"));
  const bin = process.env.MARIADB_BIN!;
  const exe = (name: string) => join(bin, name + (process.platform === "win32" ? ".exe" : ""));
  const data = join(dir, "db"),
    port = await freePort();
  const previous = process.env.FILES_DIR;
  process.env.FILES_DIR = join(dir, "files");
  let server: ReturnType<typeof spawn> | undefined;
  let admin: ReturnType<typeof createDatabase> | undefined;
  let db: ReturnType<typeof createDatabase> | undefined;
  let app: ReturnType<typeof Fastify> | undefined;
  try {
    await promisify(execFile)(exe("mariadb-install-db"), [`--datadir=${data}`, "--silent"], {
      cwd: dir,
      timeout: 90_000,
    });
    server = spawn(
      exe("mariadbd"),
      [
        "--no-defaults",
        `--datadir=${data}`,
        `--port=${port}`,
        "--bind-address=127.0.0.1",
        "--skip-grant-tables",
        "--skip-log-bin",
        "--console",
      ],
      { cwd: dir, stdio: "ignore" },
    );
    for (let i = 0; i < 200 && !(await reachable(port)); i++) {
      if (server.exitCode !== null) throw new Error(`MariaDB exited ${server.exitCode}`);
      await delay(100);
    }
    if (!(await reachable(port))) throw new Error("Isolated MariaDB did not start.");
    const config = {
      DB_HOST: "127.0.0.1",
      DB_PORT: port,
      DB_USER: "root",
      DB_PASSWORD: "",
      DB_NAME: "mysql",
    };
    admin = createDatabase(config);
    const location = await sql<{ dir: string }>`SELECT @@datadir AS dir`.execute(admin);
    assert.equal(
      resolve(location.rows[0]!.dir),
      resolve(data),
      "Refuse to write to any other server",
    );
    await sql`CREATE DATABASE private_files_test CHARACTER SET utf8mb4`.execute(admin);
    db = createDatabase({ ...config, DB_NAME: "private_files_test" });
    await runMigrations(db, platformMigrations);
    await createTable(db, "test_requests", [
      column.image("photo"),
      column.images("photos"),
      column.file("scan"),
      column.decimal("latitude", 10, 7),
    ]);
    await createTable(db, "test_samples", [
      column.parent("requests", "test_requests"),
      column.image("photo"),
      column.images("photos"),
      column.file("scan"),
    ]);
    const lineSchema = defineSchema({
      photo: field.image({ open: ["requests.view", "requests.files"] }),
      photos: field.images({ max: 2 }),
      scan: field.file(),
    });
    const schema = defineSchema({
      photo: field.image(),
      photos: field.images({ max: 2 }),
      scan: field.file({ change: "requests.sign" }),
      latitude: field.number(),
      samples: field.lines(lineSchema),
    });
    const line = defineModule<BaseRecord>({
      name: "samples",
      table: "test_samples",
      label: "Sample",
      schema: lineSchema,
      lineOf: "requests",
    });
    const module = defineModule<BaseRecord>({
      name: "requests",
      table: "test_requests",
      label: "Request",
      schema,
      lines: [{ field: "samples", module: line }],
    });
    app = Fastify();
    registerErrorHandler(app);
    await registerFileMultipart(app);
    const actors: Record<string, Actor> = {
      a: {
        uuid: "USER0001",
        name: "A",
        role: "user",
        permissions: [
          "requests.create",
          "requests.update",
          "requests.view",
          "requests.delete",
          "requests.restore",
          "requests.files",
          "requests.sign",
          "other.create",
        ],
      },
      b: {
        uuid: "USER0002",
        name: "B",
        role: "user",
        permissions: ["requests.create", "requests.update", "requests.view", "requests.restore"],
      },
      c: { uuid: "USER0003", name: "C", role: "user", permissions: [] },
    };
    module.register(app, {
      db,
      activity: activityLog,
      firmScopedTables: new Set(),
      addPermissions() {},
      addRoleDefaults() {},
      can: (permission) => async (request) => {
        const actor = actors[String(request.headers["x-test-user"])];
        if (!actor) throw new HttpError(401, "signed-out", "Sign in");
        if (!actor.permissions?.includes(permission))
          throw new HttpError(403, "forbidden", "Denied");
        request.actor = actor;
      },
    });
    const other = defineModule<BaseRecord>({
      name: "other",
      table: "test_requests",
      label: "Other",
      schema,
      lines: [
        {
          field: "samples",
          module: defineModule<BaseRecord>({
            name: "other-samples",
            table: "test_samples",
            label: "Sample",
            schema: lineSchema,
            lineOf: "other",
          }),
        },
      ],
    });
    other.register(app, {
      db,
      activity: activityLog,
      firmScopedTables: new Set(),
      addPermissions() {},
      addRoleDefaults() {},
      can: (permission) => async (request) => {
        const actor = actors[String(request.headers["x-test-user"])];
        if (!actor) throw new HttpError(401, "signed-out", "Sign in");
        if (!actor.permissions?.includes(permission))
          throw new HttpError(403, "forbidden", "Denied");
        request.actor = actor;
      },
    });
    await app.ready();
    const call = (
      method: "GET" | "POST" | "PATCH" | "DELETE",
      url: string,
      payload?: object | Buffer,
      user = "a",
      contentType?: string,
    ) =>
      app!.inject({
        method,
        url,
        payload,
        headers: { "x-test-user": user, ...(contentType ? { "content-type": contentType } : {}) },
      });
    const upload = async (fieldName: string, bytes = png(), name = "photo.png", user = "a") => {
      const boundary = "test-upload-boundary";
      const body = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
        ),
        bytes,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      return call(
        "POST",
        `/api/requests/files?field=${fieldName}`,
        body,
        user,
        `multipart/form-data; boundary=${boundary}`,
      );
    };
    const put = async (fieldName: string, bytes = png(), name = "photo.png") => {
      const res = await upload(fieldName, bytes, name);
      assert.equal(res.statusCode, 201, res.body);
      return res.json().uuid as string;
    };
    const photo = await put("photo"),
      photos = await put("photos"),
      scan = await put("scan", Buffer.from("%PDF-1.7\n%%EOF"), "scan.pdf");
    const lp = await put("samples.photo"),
      lps = await put("samples.photos"),
      ls = await put("samples.scan", Buffer.from("%PDF-1.7\n%%EOF"), "scan.pdf");
    const disk = await readFile(join(dir, "files", photo + ".data"));
    assert.equal(disk.includes(Buffer.from("private-location")), false);
    const created = await call("POST", "/api/requests", {
      photo,
      photos: [photos],
      scan,
      latitude: 11.1085242,
      samples: [{ photo: lp, photos: [lps], scan: ls }],
    });
    assert.equal(created.statusCode, 201, created.body);
    const record = created.json(),
      id = record.uuid;
    assert.equal(record.latitude, 11.1085242);
    assert.equal((await call("GET", "/api/requests")).json().items[0].latitude, 11.1085242);
    assert.deepEqual(record.samples[0].photos, [lps]);
    assert.equal((await call("GET", `/api/requests/${id}/files/${photo}`)).statusCode, 200);
    assert.equal((await call("GET", `/api/requests/${id}/files/${photo}/thumb`)).statusCode, 200);
    assert.equal(
      (await call("GET", `/api/requests/${id}/files/${scan}`)).headers[
        "content-disposition"
      ]?.startsWith("attachment"),
      true,
    );
    assert.equal(
      (await call("GET", `/api/requests/${id}/files/${photo}`, undefined, "out")).statusCode,
      404,
    );
    assert.equal(
      (await call("GET", `/api/requests/${id}/files/${photo}`, undefined, "b")).statusCode,
      404,
    );
    assert.equal(
      (await call("GET", `/api/requests/${id}/files/${lp}`, undefined, "b")).statusCode,
      200,
    );
    const listed = await call("GET", `/api/requests/${id}/files`);
    assert.equal(listed.statusCode, 200);
    assert.deepEqual(
      new Set(listed.json().map((f: { uuid: string }) => f.uuid)),
      new Set([photo, photos, scan, lp, lps, ls]),
    );
    const visible = (await call("GET", `/api/requests/${id}/files`, undefined, "b")).json();
    assert.deepEqual(
      visible.map((f: { uuid: string }) => f.uuid),
      [lp],
    );
    assert.deepEqual(visible[0], {
      uuid: lp,
      field: "samples.photo",
      row: record.samples[0].uuid,
      name: "photo.png",
      type: "image/png",
      size: visible[0].size,
    });
    assert.equal(
      (await call("GET", `/api/requests/${id}/files`, undefined, "out")).statusCode,
      404,
    );
    const opens = await db
      .selectFrom("cx_activity")
      .selectAll()
      .where("action", "=", "open")
      .execute();
    assert.equal(opens.length, 3);
    assert.equal((await upload("photo", Buffer.from("<svg/>"), "good.png")).statusCode, 422);
    assert.equal((await upload("photo", Buffer.from("<html/>"), "good.jpg")).statusCode, 422);
    assert.equal(
      (await upload("photo", Buffer.alloc(5 * 1024 * 1024 + 1), "big.png")).statusCode,
      422,
    );
    assert.equal(
      (await upload("photo", Buffer.concat([png(), Buffer.alloc(5 * 1024 * 1024)]), "big.png"))
        .statusCode,
      422,
    );
    assert.equal((await upload("photo", png(), "../bad.png")).statusCode, 422);
    const foreign = (await upload("photo", png(), "other.png", "b")).json().uuid as string;
    assert.equal(
      (await call("POST", "/api/requests", { photo: foreign, latitude: 1, samples: [] }))
        .statusCode,
      422,
    );
    assert.equal(
      (await call("POST", "/api/requests", { photo, latitude: 1, samples: [] })).statusCode,
      422,
    );
    assert.equal(
      (await call("POST", "/api/other", { photo, latitude: 1, samples: [] })).statusCode,
      422,
    );
    assert.equal((await call("PATCH", `/api/requests/${id}`, { scan: null }, "b")).statusCode, 403);
    assert.equal((await upload("scan", png(), "signature.png", "b")).statusCode, 403);
    assert.equal((await upload("photo", png(), "photo.png", "c")).statusCode, 403);
    const extra = await put("photos");
    assert.equal(
      (await call("PATCH", `/api/requests/${id}`, { photos: [photos, extra, photo], latitude: 2 }))
        .statusCode,
      422,
    );
    assert.equal(
      (
        await db
          .selectFrom("cx_files")
          .select("attached_at")
          .where("uuid", "=", extra)
          .executeTakeFirst()
      )?.attached_at,
      null,
    );
    await lockFiles(db, [photo], "Issued report");
    const replacement = await put("photo");
    const updated = await call("PATCH", `/api/requests/${id}`, {
      photo: replacement,
      photos: [],
      latitude: 12.1085242,
      version: record.version,
      samples: record.samples,
    });
    assert.equal(updated.statusCode, 200, updated.body);
    assert.equal(updated.json().latitude, 12.1085242);
    const latest = updated.json();
    assert.equal((await call("GET", `/api/requests/${id}/files/${photo}`)).statusCode, 200);
    assert.equal((await call("GET", `/api/requests/${id}/files/${photos}`)).statusCode, 404);
    assert.equal(await cleanPrivateFiles(db), 1);

    // A replaced file can be restored while it exists, and disappears cleanly after deletion.
    const old = await put("photo"),
      oldLine = await put("samples.photos");
    const fresh = await put("photo");
    const made = await call("POST", "/api/requests", {
      photo: old,
      latitude: 1,
      samples: [{ photos: [oldLine] }],
    });
    assert.equal(made.statusCode, 201, made.body);
    const r = made.json();
    const changed = await call("PATCH", `/api/requests/${r.uuid}`, {
      photo: fresh,
      samples: r.samples,
      version: r.version,
    });
    assert.equal(changed.statusCode, 200, changed.body);
    const version = await db
      .selectFrom("cx_activity")
      .select("uuid")
      .where("table_name", "=", "test_requests")
      .where("record_uuid", "=", r.uuid)
      .where("action", "=", "update")
      .orderBy("id", "desc")
      .executeTakeFirstOrThrow();
    const back = await call("POST", `/api/requests/${r.uuid}/restore`, { version: version.uuid });
    assert.equal(back.statusCode, 200, back.body);
    assert.equal(back.json().photo, old);
    assert.equal(
      (
        await db
          .selectFrom("cx_files")
          .select("delete_on")
          .where("uuid", "=", old)
          .executeTakeFirstOrThrow()
      ).delete_on,
      null,
    );
    const changedAgain = await call("PATCH", `/api/requests/${r.uuid}`, {
      photo: null,
      samples: back.json().samples,
      version: back.json().version,
    });
    assert.equal(changedAgain.statusCode, 200, changedAgain.body);
    const early = new Date("2020-01-01T00:00:00Z");
    await db.updateTable("cx_files").set({ delete_on: early }).where("uuid", "=", old).execute();
    await setDeleteDate(db, "requests", r.uuid, "2099-01-01");
    const oldDate = await db
      .selectFrom("cx_files")
      .select("delete_on")
      .where("uuid", "=", old)
      .executeTakeFirstOrThrow();
    assert.match(String(oldDate.delete_on), /^2020-01-01/);
    assert.equal(await cleanPrivateFiles(db), 2); // old and fresh, both replaced
    const missingBack = await call("POST", `/api/requests/${r.uuid}/restore`, {
      version: version.uuid,
    });
    assert.equal(missingBack.statusCode, 200, missingBack.body);
    assert.equal(missingBack.json().photo, null);
    assert.deepEqual(missingBack.json().samples[0].photos, [oldLine]);
    assert.equal((await call("DELETE", `/api/requests/${r.uuid}`)).statusCode, 204);
    assert.deepEqual(await deleteFilesOf(db, "requests", r.uuid), []);
    const undeleted = await call("POST", `/api/requests/${r.uuid}/restore`, {});
    assert.equal(undeleted.statusCode, 200, undeleted.body);
    assert.deepEqual(undeleted.json().samples[0].photos, []);
    const savedAgain = await call("PATCH", `/api/requests/${r.uuid}`, { latitude: 3 });
    assert.equal(savedAgain.statusCode, 200, savedAgain.body);
    const history = await call("GET", `/api/requests/${r.uuid}/history`);
    assert.ok(history.json().some((e: { action: string }) => e.action === "file-delete"));
    const firstHistory = await call("GET", `/api/requests/${id}/history`);
    assert.ok(firstHistory.json().some((e: { action: string }) => e.action === "open"));

    // Existing nullable JSON columns are normalized at every level.
    await db
      .updateTable("test_requests")
      .set({ photos: null })
      .where("uuid", "=", r.uuid)
      .execute();
    await db
      .updateTable("test_samples")
      .set({ photos: null })
      .where("uuid", "=", r.samples[0].uuid)
      .execute();
    const normalized = await call("GET", `/api/requests/${r.uuid}`);
    assert.deepEqual(normalized.json().photos, []);
    assert.deepEqual(normalized.json().samples[0].photos, []);
    const resaved = await call("PATCH", `/api/requests/${r.uuid}`, normalized.json());
    assert.equal(resaved.statusCode, 200, resaved.body);

    const stale = join(dir, "files", randomUUID() + ".tmp"),
      recent = join(dir, "files", randomUUID() + ".tmp");
    await writeFile(stale, "old");
    await writeFile(recent, "new");
    await utimes(stale, early, early);
    await cleanPrivateFiles(db);
    await assert.rejects(readFile(stale), { code: "ENOENT" });
    assert.equal(await readFile(recent, "utf8"), "new");

    // A disk failure leaves a tombstone. It cannot be used and the next job retries it.
    const stuck = await put("photo");
    const stuckRecord = (
      await call("POST", "/api/requests", { photo: stuck, latitude: 1, samples: [] })
    ).json();
    await call("PATCH", `/api/requests/${stuckRecord.uuid}`, { latitude: 2 });
    const stuckVersion = await db
      .selectFrom("cx_activity")
      .select("uuid")
      .where("table_name", "=", "test_requests")
      .where("record_uuid", "=", stuckRecord.uuid)
      .where("action", "=", "update")
      .orderBy("id", "desc")
      .executeTakeFirstOrThrow();
    const diskPath = join(dir, "files", stuck + ".data"),
      backup = diskPath + ".backup";
    await rename(diskPath, backup);
    await mkdir(diskPath);
    await setDeleteDate(db, "requests", stuckRecord.uuid, new Date(0));
    const warnings: string[] = [];
    assert.equal(await cleanPrivateFiles(db, (s) => warnings.push(s)), 0);
    assert.ok(warnings.length);
    const tombstone = await db
      .selectFrom("cx_files")
      .selectAll()
      .where("uuid", "=", stuck)
      .executeTakeFirstOrThrow();
    assert.ok(tombstone.deleted_at);
    assert.equal((await call("GET", `/api/requests/${stuckRecord.uuid}/files`)).json().length, 0);
    assert.equal(
      (await call("GET", `/api/requests/${stuckRecord.uuid}/files/${stuck}`)).statusCode,
      404,
    );
    await assert.rejects(lockFiles(db, [stuck], "issued"), { statusCode: 422 });
    assert.equal(
      (await call("PATCH", `/api/requests/${stuckRecord.uuid}`, { photo: stuck })).statusCode,
      422,
    );
    const restoreStuck = await call("POST", `/api/requests/${stuckRecord.uuid}/restore`, {
      version: stuckVersion.uuid,
    });
    assert.equal(restoreStuck.statusCode, 200, restoreStuck.body);
    assert.equal(restoreStuck.json().photo, null);
    await rmdir(diskPath);
    await rename(backup, diskPath);
    assert.equal(await cleanPrivateFiles(db), 1);
    assert.equal(
      await db.selectFrom("cx_files").select("uuid").where("uuid", "=", stuck).executeTakeFirst(),
      undefined,
    );

    // Missing modules, records and line rows must not prevent removal.
    const orphan = await put("photo"),
      orphanRow = await put("samples.photo"),
      orphanRoot = await put("photo");
    const orphanRecord = (
      await call("POST", "/api/requests", {
        photo: orphan,
        latitude: 1,
        samples: [{ photo: orphanRow }],
      })
    ).json();
    const missingRoot = (
      await call("POST", "/api/requests", { photo: orphanRoot, latitude: 1, samples: [] })
    ).json();
    await db
      .updateTable("cx_files")
      .set({ module: "unregistered" })
      .where("uuid", "=", orphan)
      .execute();
    await db.deleteFrom("test_samples").where("uuid", "=", orphanRecord.samples[0].uuid).execute();
    await db.deleteFrom("test_requests").where("uuid", "=", missingRoot.uuid).execute();
    await db
      .updateTable("cx_files")
      .set({ delete_on: sql`CURRENT_TIMESTAMP` })
      .where("uuid", "in", [orphan, orphanRow, orphanRoot])
      .execute();
    const missingWarnings: string[] = [];
    assert.equal(await cleanPrivateFiles(db, (s) => missingWarnings.push(s)), 3);
    assert.equal(missingWarnings.length, 3);

    // Restores preserve planned dates and enforce change rights on swaps and removals.
    const signed = await put("scan", Buffer.from("%PDF-1.7\n%%EOF"), "old.pdf");
    const signedNew = await put("scan", Buffer.from("%PDF-1.7\n%%EOF"), "new.pdf");
    const signedRecord = (
      await call("POST", "/api/requests", { scan: signed, latitude: 1, samples: [] })
    ).json();
    const swap = await call("PATCH", `/api/requests/${signedRecord.uuid}`, { scan: signedNew });
    assert.equal(swap.statusCode, 200, swap.body);
    const signedVersion = await db
      .selectFrom("cx_activity")
      .select("uuid")
      .where("table_name", "=", "test_requests")
      .where("record_uuid", "=", signedRecord.uuid)
      .where("action", "=", "update")
      .orderBy("id", "desc")
      .executeTakeFirstOrThrow();
    const planned = "2099-03-04 12:00:00";
    await setDeleteDate(db, "requests", signedRecord.uuid, planned);
    const denied = await call(
      "POST",
      `/api/requests/${signedRecord.uuid}/restore`,
      { version: signedVersion.uuid },
      "b",
    );
    assert.equal(denied.statusCode, 403, denied.body);
    assert.equal((await call("GET", `/api/requests/${signedRecord.uuid}`)).json().scan, signedNew);
    const restoredSigned = await call("POST", `/api/requests/${signedRecord.uuid}/restore`, {
      version: signedVersion.uuid,
    });
    assert.equal(restoredSigned.statusCode, 200, restoredSigned.body);
    const restoredFile = await db
      .selectFrom("cx_files")
      .select("delete_on")
      .where("uuid", "=", signed)
      .executeTakeFirstOrThrow();
    assert.equal(String(restoredFile.delete_on), planned);
    const same = await call(
      "POST",
      `/api/requests/${signedRecord.uuid}/restore`,
      { version: signedVersion.uuid },
      "b",
    );
    assert.equal(same.statusCode, 200, same.body);
    assert.equal(
      String(
        (
          await db
            .selectFrom("cx_files")
            .select("delete_on")
            .where("uuid", "=", signed)
            .executeTakeFirstOrThrow()
        ).delete_on,
      ),
      planned,
    );
    assert.equal(await cleanPrivateFiles(db), 1); // The superseded scan remains eligible for cleanup.
    const blank = (await call("POST", "/api/requests", { latitude: 1, samples: [] })).json();
    const added = await put("scan", Buffer.from("%PDF-1.7\n%%EOF"), "added.pdf");
    await call("PATCH", `/api/requests/${blank.uuid}`, { scan: added });
    const beforeAdd = await db
      .selectFrom("cx_activity")
      .select("uuid")
      .where("table_name", "=", "test_requests")
      .where("record_uuid", "=", blank.uuid)
      .where("action", "=", "update")
      .executeTakeFirstOrThrow();
    assert.equal(
      (await call("POST", `/api/requests/${blank.uuid}/restore`, { version: beforeAdd.uuid }, "b"))
        .statusCode,
      403,
    );
    assert.equal((await call("GET", `/api/requests/${blank.uuid}`)).json().scan, added);
    assert.equal((await call("DELETE", `/api/requests/${id}`)).statusCode, 204);
    const restored = await call("POST", `/api/requests/${id}/restore`, {});
    assert.equal(restored.statusCode, 200, restored.body);
    assert.equal(restored.json().samples[0].uuid, latest.samples[0].uuid);
    assert.equal((await call("GET", `/api/requests/${id}/files/${lp}`)).statusCode, 200);
    await setDeleteDate(db, "requests", id, new Date(0));
    const counts = await Promise.all([cleanPrivateFiles(db), cleanPrivateFiles(db)]);
    assert.equal(counts[0]! + counts[1]!, 5);
    assert.deepEqual(await deleteFilesOf(db, "requests", id), [photo]);
    assert.equal((await call("GET", `/api/requests/${id}/files/${photo}`)).statusCode, 200);
    assert.equal(
      (
        await db
          .selectFrom("cx_files")
          .select("uuid")
          .where("uuid", "=", foreign)
          .executeTakeFirst()
      )?.uuid,
      foreign,
    );
    await db
      .updateTable("cx_files")
      .set({ created_at: sql`DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 25 HOUR)` })
      .where("uuid", "=", foreign)
      .execute();
    assert.equal(await cleanPrivateFiles(db), 1);
    if (process.env.SMOKE_APPS === "1")
      for (const name of ["tconnect", "texlabs"] as const) await smokeApp(name, admin, port, dir);
  } finally {
    await app?.close();
    await db?.destroy();
    await admin?.destroy();
    if (server && server.exitCode === null) {
      const ended = new Promise<void>((ok) => server!.once("exit", () => ok()));
      server.kill();
      await ended;
    }
    if (previous === undefined) delete process.env.FILES_DIR;
    else process.env.FILES_DIR = previous;
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
