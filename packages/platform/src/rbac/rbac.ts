import type { Database } from "@codexsun/framework";
import { sql } from "@codexsun/framework";

/** Permission keys of a role. sa gets ["*"] (everything). */
export async function permissionsOf(db: Database, role: string): Promise<string[]> {
  if (role === "sa") return ["*"];
  const rows = await db
    .selectFrom("cx_role_permissions")
    .select("permission_key")
    .where("role_key", "=", role)
    .execute();
  return rows.map((row) => String(row.permission_key));
}

/**
 * Makes sure every permission exists, and that admin has all of them (admins run the company).
 * The user role gets nothing automatically: an admin grants what users may do.
 */
export async function syncPermissions(db: Database, keys: string[]): Promise<void> {
  if (!keys.length) return;
  await sql`INSERT IGNORE INTO cx_permissions (\`key\`) VALUES ${sql.join(keys.map((key) => sql`(${key})`))}`.execute(
    db,
  );
  await sql`INSERT IGNORE INTO cx_role_permissions (role_key, permission_key) VALUES ${sql.join(
    keys.map((key) => sql`('admin', ${key})`),
  )}`.execute(db);
}
