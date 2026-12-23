import { randomUUID } from "node:crypto";
import type { Database } from "@codexsun/framework";
import { hashPassword } from "./passwords.ts";

const DESKS = [
  { role: "sa", name: "Super Admin", email: "SA_EMAIL", password: "SA_PASSWORD" },
  { role: "admin", name: "Admin", email: "ADMIN_EMAIL", password: "ADMIN_PASSWORD" },
  { role: "user", name: "User", email: "USER_EMAIL", password: "USER_PASSWORD" },
] as const;

/**
 * Default desk users from .env (SA_/ADMIN_/USER_EMAIL and _PASSWORD). Only creates missing users;
 * never changes an existing user's password. Returns the emails it created.
 */
export async function seedDeskUsers(
  db: Database,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string[]> {
  const created: string[] = [];
  for (const desk of DESKS) {
    const email = env[desk.email]?.trim().toLowerCase();
    const password = env[desk.password];
    if (!email || !password) continue;
    const existing = await db
      .selectFrom("cx_users")
      .select("id")
      .where("email", "=", email)
      .executeTakeFirst();
    if (existing) continue;
    await db
      .insertInto("cx_users")
      .values({
        uuid: randomUUID(),
        email,
        name: desk.name,
        role: desk.role,
        password_hash: await hashPassword(password),
      })
      .execute();
    created.push(email);
  }
  return created;
}
