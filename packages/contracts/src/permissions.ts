/** What can be done to records of a module. Each becomes the permission "<module>.<action>". */
export const ACTIONS = ["view", "create", "update", "delete", "restore", "export"] as const;
export type Action = (typeof ACTIONS)[number];

/** "users.create" */
export const permission = (module: string, action: Action) => `${module}.${action}`;

/** All permissions of one module, e.g. users.view … users.export. */
export const modulePermissions = (module: string) =>
  ACTIONS.map((action) => permission(module, action));

/** Platform permissions (not tied to one module). */
export const PLATFORM_PERMISSIONS = ["activity.view", "roles.manage"] as const;
