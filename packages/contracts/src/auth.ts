/** Built-in roles: sa can do everything; admin gets every module permission; user gets only what admins grant. */
export const ROLES = ["sa", "admin", "user"] as const;
export type Role = (typeof ROLES)[number];

export const FIRM_ROLES = ["owner", "accountant", "staff"] as const;
export type FirmRole = (typeof FIRM_ROLES)[number];
export type FirmSummary = { uuid: string; name: string; code: string; role: FirmRole };

/** The signed-in user as the web sees it (GET /api/auth/me). */
export type AuthUser = {
  uuid: string;
  name: string;
  email: string;
  role: Role;
  /** Permission keys, e.g. ["users.view", "users.create"]. sa gets ["*"]. */
  permissions: string[];
  /** Firm choices are optional so apps without firm-scoped modules keep their existing session shape. */
  firms?: FirmSummary[];
  firm?: FirmSummary | null;
};

/** True when the user may do it ("*" = everything). */
export const allowed = (user: Pick<AuthUser, "permissions"> | null | undefined, key: string) =>
  Boolean(user && (user.permissions.includes("*") || user.permissions.includes(key)));
