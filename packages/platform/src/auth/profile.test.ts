import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  createApp,
  loadEnv,
  type Database,
  type IActivityLog,
} from "@codexsun/framework";
import { LoginFailureLimiter } from "./login-protection.ts";
import { registerAuth } from "./routes.ts";

const sessionToken = "signed-in-profile-session";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const owner = {
  id: 1,
  uuid: "owner-user",
  name: "Owner Name",
  email: "owner@example.test",
  role: "admin",
  password_hash: "old-hash",
  status: "active",
  is_active: 1,
  deleted_at: null,
};
const other = { ...owner, id: 2, uuid: "other-user", name: "Other Name", email: "other@example.test" };

class ProfileDatabase {
  users = [structuredClone(owner), structuredClone(other)];
  sessions = [
    { token_hash: hash(sessionToken), user_id: owner.id, expires_at: new Date(Date.now() + 60_000) },
    { token_hash: hash("other-owner-session"), user_id: owner.id, expires_at: new Date(Date.now() + 60_000) },
    { token_hash: hash("other-user-session"), user_id: other.id, expires_at: new Date(Date.now() + 60_000) },
  ];
  activity: Array<Record<string, unknown>> = [];

  selectFrom(table: string) {
    const filters: Array<[string, string, unknown]> = [];
    let joinUser = false;
    const query = {
      innerJoin: () => {
        joinUser = true;
        return query;
      },
      selectAll: () => query,
      select: () => query,
      where: (column: string, operator: string, value: unknown) => {
        filters.push([column, operator, value]);
        return query;
      },
      orderBy: () => query,
      execute: async () => [],
      executeTakeFirst: async () => {
        const matches = (row: Record<string, unknown>, source: string) =>
          filters
            .filter(([column]) => column.startsWith(`${source}.`) || !column.includes("."))
            .every(([column, operator, value]) => {
            const key = column.split(".").at(-1)!;
            const actual = row[key];
            if (operator === "is") return value === null ? actual == null : actual === value;
            if (operator === "!=") return actual !== value;
            return actual === value;
          });
        if (table === "cx_users") return this.users.find((user) => matches(user, "cx_users"));
        if (table === "cx_sessions") {
          const session = this.sessions.find((item) => matches(item, "cx_sessions"));
          if (!session || !joinUser) return session;
          const user = this.users.find((item) => item.id === session.user_id);
          return user && matches(user, "cx_users")
            ? { ...user, user_id: user.id, session_expires_at: session.expires_at }
            : undefined;
        }
        return undefined;
      },
    };
    return query;
  }

  updateTable(table: string) {
    let values: Record<string, unknown> = {};
    let id: unknown;
    const query = {
      set: (next: Record<string, unknown>) => {
        values = next;
        return query;
      },
      where: (_column: string, _operator: string, value: unknown) => {
        id = value;
        return query;
      },
      execute: async () => {
        if (table === "cx_users") {
          const user = this.users.find((item) => item.id === id);
          if (user) Object.assign(user, values);
        }
      },
    };
    return query;
  }

  deleteFrom(table: string) {
    const filters: Array<[string, string, unknown]> = [];
    const query = {
      where: (column: string, operator: string, value: unknown) => {
        filters.push([column, operator, value]);
        return query;
      },
      execute: async () => {
        if (table === "cx_sessions")
          this.sessions = this.sessions.filter((session) =>
            !filters.every(([column, operator, value]) => {
              const actual = session[column as keyof typeof session];
              return operator === "!=" ? actual !== value : actual === value;
            }),
          );
      },
    };
    return query;
  }

  transaction() {
    return { execute: (callback: (trx: this) => Promise<unknown>) => callback(this) };
  }
}

async function profileApp(now: () => number = () => 10_000) {
  const env = loadEnv({
    APP_NAME: "Profile test",
    NODE_ENV: "test",
    HOST: "127.0.0.1",
    PORT: "3402",
    DB_HOST: "127.0.0.1",
    DB_PORT: "3306",
    DB_USER: "test",
    DB_PASSWORD: "",
    DB_NAME: "profile_test",
    DB_POOL: "1",
    DB_PREFIX: "",
    LOG_LEVEL: "silent",
  });
  const app = await createApp({ env, name: "Profile test", version: "test" });
  const db = new ProfileDatabase();
  const entries: Array<Record<string, unknown>> = [];
  await registerAuth(app, db as unknown as Database, {
    secure: false,
    limiter: new LoginFailureLimiter({ now }),
    passwordVerifier: async (password, storedHash) => password === "current" && storedHash === "old-hash",
    passwordHasher: async (password) => `hashed:${password}`,
    activity: {
      record: async (_trx: unknown, entry: unknown) => {
        entries.push(entry as unknown as Record<string, unknown>);
      },
    } as unknown as Pick<IActivityLog, "record">,
  });
  await app.ready();
  return { app, db, entries };
}

function saveProfile(app: Awaited<ReturnType<typeof profileApp>>["app"], body: Record<string, unknown>) {
  return app.inject({
    method: "PATCH",
    url: "/api/auth/profile",
    headers: { cookie: `cx_session=${sessionToken}` },
    payload: body,
  });
}

test("profile rejects a wrong current password and counts it toward the login limit", async () => {
  let now = 1_000;
  const { app, db } = await profileApp(() => now);
  try {
    const body = { currentPassword: "wrong", newPassword: "Different-456", repeatPassword: "Different-456" };
    for (let attempt = 0; attempt < 4; attempt += 1)
      assert.equal((await saveProfile(app, body)).statusCode, 401);
    const fifth = await saveProfile(app, body);
    assert.equal(fifth.statusCode, 429);
    assert.equal(fifth.headers["retry-after"], "900");
    assert.equal((await saveProfile(app, { ...body, currentPassword: "current" })).statusCode, 429);
    assert.equal(db.users[0]?.password_hash, "old-hash");
    now += 15 * 60 * 1000;
  } finally {
    await app.close();
  }
});

test("profile rejects short, unchanged, common, and email passwords", async () => {
  const { app, db } = await profileApp();
  try {
    const cases = [
      { currentPassword: "current", newPassword: "short", repeatPassword: "short" },
      { currentPassword: "current", newPassword: "current", repeatPassword: "current" },
      { currentPassword: "current", newPassword: "Password123", repeatPassword: "Password123" },
      { currentPassword: "current", newPassword: "Longer-456", repeatPassword: "Different-456" },
      {
        currentPassword: "current",
        newPassword: owner.email,
        repeatPassword: owner.email,
      },
    ];
    for (const body of cases) assert.equal((await saveProfile(app, body)).statusCode, 422);
    assert.equal(db.users[0]?.password_hash, "old-hash");
  } finally {
    await app.close();
  }
});

test("profile changes only the signed-in user, ends other sessions, and logs no secrets", async () => {
  const { app, db, entries } = await profileApp();
  try {
    const response = await saveProfile(app, {
      name: "New Owner",
      currentPassword: "current",
      newPassword: "Longer-456-Private",
      repeatPassword: "Longer-456-Private",
    });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), {
      id: owner.uuid,
      uuid: owner.uuid,
      name: "New Owner",
      email: owner.email,
      role: owner.role,
      permissions: [],
      firms: [],
      firm: null,
    });
    assert.equal(db.users[0]?.password_hash, "hashed:Longer-456-Private");
    assert.equal(db.users[0]?.email, owner.email);
    assert.equal(db.users[0]?.role, owner.role);
    assert.equal(db.users[1]?.name, other.name);
    assert.deepEqual(db.sessions.map((session) => session.token_hash), [hash(sessionToken), hash("other-user-session")]);
    assert.equal(entries.length, 1);
    const audit = JSON.stringify(entries[0]);
    for (const secret of ["current", "Longer-456-Private", "old-hash", "hashed:Longer-456-Private"])
      assert.equal(audit.includes(secret), false);
    assert.equal("password_hash" in response.json(), false);
  } finally {
    await app.close();
  }
});

test("profile updates only the signed-in account even when another user id is sent", async () => {
  const { app, db } = await profileApp();
  try {
    const response = await saveProfile(app, { userUuid: other.uuid, name: "Changed Owner" });
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().uuid, owner.uuid);
    assert.equal(db.users[0]?.name, "Changed Owner");
    assert.equal(db.users[1]?.name, other.name);
  } finally {
    await app.close();
  }
});
