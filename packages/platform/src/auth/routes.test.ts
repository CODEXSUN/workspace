import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { createApp, type Database, hashPassword, loadEnv } from "@codexsun/framework";
import { LoginFailureLimiter } from "./login-protection.ts";
import { registerAuth } from "./routes.ts";

const knownEmail = "owner@example.test";
const testUser = {
  id: 1,
  uuid: "test-user-1",
  name: "Test Owner",
  email: knownEmail,
  role: "sa",
  password_hash: "known-password-hash",
  status: "active",
  is_active: 1,
};

function authDatabase(
  users: Array<typeof testUser>,
  inserted: unknown[] = [],
  deleted: unknown[] = [],
) {
  return {
    selectFrom(table: string) {
      let email = "";
      const query = {
        innerJoin: () => query,
        select: () => query,
        selectAll: () => query,
        orderBy: () => query,
        execute: async () => [],
        where: (column: string, _operator: string, value: unknown) => {
          if (table === "cx_users" && column === "email") email = String(value);
          return query;
        },
        executeTakeFirst: async () =>
          table === "cx_users" ? users.find((user) => user.email === email) : undefined,
      };
      return query;
    },
    insertInto(table: string) {
      return {
        values(value: unknown) {
          return {
            execute: async () => {
              if (table === "cx_sessions") inserted.push(value);
            },
          };
        },
      };
    },
    deleteFrom(table: string) {
      let tokenHash = "";
      const query = {
        where: (_column: string, _operator: string, value: unknown) => {
          tokenHash = String(value);
          return query;
        },
        execute: async () => {
          deleted.push({ table, tokenHash });
        },
      };
      return query;
    },
  } as unknown as Database;
}

async function authApp(options: {
  now: () => number;
  users?: Array<typeof testUser>;
  verify: (password: string, storedHash: string) => Promise<boolean>;
  remoteProxies?: string[];
}) {
  const env = loadEnv({
    APP_NAME: "Login test",
    NODE_ENV: "test",
    HOST: "127.0.0.1",
    PORT: "3401",
    DB_HOST: "127.0.0.1",
    DB_PORT: "3306",
    DB_USER: "test",
    DB_PASSWORD: "",
    DB_NAME: "login_test",
    DB_POOL: "1",
    DB_PREFIX: "",
    LOG_LEVEL: "silent",
  });
  const app = await createApp({ env, name: "Login test", version: "test" });
  const inserted: unknown[] = [];
  const deleted: unknown[] = [];
  await registerAuth(app, authDatabase(options.users ?? [testUser], inserted, deleted), {
    secure: false,
    limiter: new LoginFailureLimiter({ now: options.now }),
    passwordVerifier: options.verify,
    trustedProxies: options.remoteProxies,
  });
  await app.ready();
  return { app, inserted, deleted };
}

test("each sign-in gets a fresh private cookie and logout revokes the matching hashed session", async () => {
  const { app, inserted, deleted } = await authApp({
    now: () => 1_000,
    verify: async (password, hash) => password === "correct" && hash === testUser.password_hash,
  });
  try {
    const first = await request(app, knownEmail, "correct");
    const second = await request(app, knownEmail, "correct");
    const firstHeader = String(first.headers["set-cookie"]);
    const secondHeader = String(second.headers["set-cookie"]);
    const firstToken = firstHeader.match(/^cx_session=([^;]+)/u)?.[1];
    const secondToken = secondHeader.match(/^cx_session=([^;]+)/u)?.[1];
    assert.ok(firstToken && secondToken);
    assert.notEqual(firstToken, secondToken);
    assert.match(firstHeader, /HttpOnly/iu);
    assert.match(firstHeader, /SameSite=Lax/iu);
    assert.equal(inserted.length, 2);
    assert.notEqual((inserted[0] as { token_hash: string }).token_hash, firstToken);

    const logout = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { cookie: `cx_session=${firstToken}` },
    });
    assert.equal(logout.statusCode, 200);
    assert.deepEqual(deleted, [
      {
        table: "cx_sessions",
        tokenHash: createHash("sha256").update(firstToken).digest("hex"),
      },
    ]);
  } finally {
    await app.close();
  }
});

function request(
  app: Awaited<ReturnType<typeof authApp>>["app"],
  email: string,
  password: string,
  remoteAddress?: string,
  forwardedFor?: string,
) {
  return app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email, password },
    ...(remoteAddress ? { remoteAddress } : {}),
    ...(forwardedFor ? { headers: { "x-forwarded-for": forwardedFor } } : {}),
  });
}

test("unknown and wrong-password logins use the same response and one password check", async () => {
  const checks: string[] = [];
  const knownHash = await hashPassword("not-used-by-this-test");
  const { app } = await authApp({
    now: () => 1_000,
    users: [{ ...testUser, password_hash: knownHash }],
    verify: async (_password, hash) => {
      checks.push(hash);
      return false;
    },
  });
  try {
    const known = await request(app, knownEmail, "wrong-password");
    const unknown = await request(app, "missing@example.test", "wrong-password");
    assert.equal(known.statusCode, 401);
    assert.equal(unknown.statusCode, 401);
    assert.equal(known.json().title, unknown.json().title);
    assert.equal(checks.length, 2);
    assert.equal(checks[0], knownHash);
    assert.match(checks[1]!, /^scrypt\$[0-9a-f]+\$[0-9a-f]+$/u);
    assert.equal(Buffer.from(checks[0]!.split("$")[2]!, "hex").length, 64);
    assert.equal(Buffer.from(checks[1]!.split("$")[2]!, "hex").length, 64);
  } finally {
    await app.close();
  }
});

test("five email failures lock even a correct password until fifteen minutes have passed", async () => {
  let now = 10_000;
  const { app, inserted } = await authApp({
    now: () => now,
    verify: async (password, hash) => password === "correct" && hash === testUser.password_hash,
  });
  try {
    for (let attempt = 0; attempt < 4; attempt += 1)
      assert.equal((await request(app, knownEmail, "wrong")).statusCode, 401);
    assert.equal((await request(app, knownEmail, "correct")).statusCode, 200);
    assert.equal(inserted.length, 1);

    for (let attempt = 0; attempt < 4; attempt += 1)
      assert.equal((await request(app, knownEmail, "wrong")).statusCode, 401);
    const fifth = await request(app, knownEmail, "wrong");
    assert.equal(fifth.statusCode, 429);
    assert.equal(fifth.headers["retry-after"], "900");
    assert.equal(fifth.json().title, "Too many sign-in attempts. Try again later.");
    const correctWhileLocked = await request(app, knownEmail, "correct");
    assert.equal(correctWhileLocked.statusCode, 429);
    assert.equal(correctWhileLocked.json().title, fifth.json().title);
    for (let attempt = 0; attempt < 4; attempt += 1)
      assert.equal((await request(app, "missing@example.test", "wrong")).statusCode, 401);
    const unknownWhileLocked = await request(app, "missing@example.test", "wrong");
    assert.equal(unknownWhileLocked.statusCode, 429);
    assert.equal(unknownWhileLocked.json().title, fifth.json().title);

    now += 15 * 60 * 1000;
    assert.equal((await request(app, knownEmail, "correct")).statusCode, 200);
  } finally {
    await app.close();
  }
});

test("thirty wrong logins from one caller address trigger its limit", async () => {
  const { app } = await authApp({ now: () => 20_000, verify: async () => false });
  try {
    for (let attempt = 0; attempt < 29; attempt += 1) {
      const response = await request(
        app,
        `unknown-${attempt}@example.test`,
        "wrong",
        "198.51.100.40",
      );
      assert.equal(response.statusCode, 401);
    }
    const thirtieth = await request(app, "another-unknown@example.test", "wrong", "198.51.100.40");
    assert.equal(thirtieth.statusCode, 429);
    assert.equal(thirtieth.headers["retry-after"], "900");
  } finally {
    await app.close();
  }
});

test("a correct password completing during the fifth failure is refused", async () => {
  let releaseWrong = () => {};
  let releaseCorrect = () => {};
  let signalWrong = () => {};
  let signalCorrect = () => {};
  const wrongStarted = new Promise<void>((resolve) => {
    signalWrong = resolve;
  });
  const correctStarted = new Promise<void>((resolve) => {
    signalCorrect = resolve;
  });
  const { app } = await authApp({
    now: () => 40_000,
    verify: async (password, hash) => {
      if (password === "wrong-in-flight") {
        signalWrong();
        return new Promise<boolean>((resolve) => {
          releaseWrong = () => resolve(false);
        });
      }
      if (password === "correct-in-flight") {
        signalCorrect();
        return new Promise<boolean>((resolve) => {
          releaseCorrect = () => resolve(hash === testUser.password_hash);
        });
      }
      return false;
    },
  });
  try {
    for (let attempt = 0; attempt < 4; attempt += 1)
      assert.equal((await request(app, knownEmail, "wrong")).statusCode, 401);
    const wrongRequest = request(app, knownEmail, "wrong-in-flight");
    await wrongStarted;
    const correctRequest = request(app, knownEmail, "correct-in-flight");
    await correctStarted;
    releaseWrong();
    assert.equal((await wrongRequest).statusCode, 429);
    releaseCorrect();
    assert.equal((await correctRequest).statusCode, 429);
  } finally {
    await app.close();
  }
});

test("a configured proxy uses forwarded client addresses for per-address limits", async () => {
  const { app } = await authApp({
    now: () => 30_000,
    verify: async () => false,
    remoteProxies: ["192.0.2.10"],
  });
  try {
    for (let attempt = 0; attempt < 29; attempt += 1) {
      const response = await request(
        app,
        `proxied-${attempt}@example.test`,
        "wrong",
        "192.0.2.10",
        "203.0.113.9",
      );
      assert.equal(response.statusCode, 401);
    }
    assert.equal(
      (await request(app, "proxied-last@example.test", "wrong", "192.0.2.10", "203.0.113.9"))
        .statusCode,
      429,
    );
    assert.equal(
      (await request(app, "other-client@example.test", "wrong", "192.0.2.10", "203.0.113.10"))
        .statusCode,
      401,
    );
  } finally {
    await app.close();
  }
});
