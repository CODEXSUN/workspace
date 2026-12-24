import type { Database } from "@codexsun/framework";
import { sql } from "@codexsun/framework";

/** Permission keys of a role. sa gets ["*"] (everything). */
export async function permissionsOf(db: Database, role: string): Promise<string[]> {
  if (role === "sa") return ["*"];
  const rows = await db
    .selectFrom("cx_role_permissions")
    .select("permission_key")
    .where("role_key", "=", role)
    .where("is_allowed", "=", true)
    .execute();
  return rows.map((row) => String(row.permission_key));
}

/**
 * Makes sure every permission exists, and that admin has all of them (admins run the company).
 * The user role gets nothing automatically: an admin grants what users may do.
 */
export async function syncPermissions(
  db: Database,
  keys: string[],
  defaults: Record<string, string[]> = {},
  scopedDefaults: Array<{ role: string; scope: string[]; grants: string[] }> = [],
): Promise<void> {
  if (!keys.length) return;
  await sql`INSERT IGNORE INTO cx_permissions (\`key\`) VALUES ${sql.join(keys.map((key) => sql`(${key})`))}`.execute(
    db,
  );
  const grants = new Map<string, Set<string>>();
  grants.set("admin", new Set(keys));
  for (const [role, permissions] of Object.entries(defaults))
    if (role !== "admin") grants.set(role, new Set(permissions));
  for (const [role, permissions] of grants) {
    if (!permissions.size) continue;
    await sql`INSERT IGNORE INTO cx_role_permissions (role_key, permission_key, is_allowed) VALUES ${sql.join(
      [...permissions].map((key) => sql`(${role}, ${key}, true)`),
    )}`.execute(db);
  }
  for (const { role, scope, grants: roleGrants } of scopedDefaults) {
    if (role !== "admin") continue;
    for (const key of scope) {
      await sql`INSERT IGNORE INTO cx_role_permissions (role_key, permission_key, is_allowed)
        VALUES (${role}, ${key}, ${roleGrants.includes(key)})`.execute(db);
    }
  }
}
