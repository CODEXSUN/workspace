/** Built-in roles: sa can do everything; admin gets every module permission; user gets only what admins grant. */
export const ROLES = ["sa", "admin", "user"] as const;
export type Role = (typeof ROLES)[number];

/** The signed-in user as the web sees it (GET /api/auth/me). */
export type AuthUser = {
  uuid: string;
  name: string;
  email: string;
  role: Role;
  /** Permission keys, e.g. ["users.view", "users.create"]. sa gets ["*"]. */
  permissions: string[];
};

/** True when the user may do it ("*" = everything). */
export const allowed = (user: Pick<AuthUser, "permissions"> | null | undefined, key: string) =>
  Boolean(user && (user.permissions.includes("*") || user.permissions.includes(key)));
