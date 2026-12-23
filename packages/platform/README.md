# @codexsun/platform 1.0.1

Platform services for every codexsun app: sign-in, roles and permissions (RBAC), and the history of every record.

```ts
await startServer({
  root,
  migrations: { ...platformMigrations, ...appMigrations },
  register: (app, db) => registerPlatform(app, db, appModules),
});
```

- **Sign-in:** `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` (with `permissions`). httpOnly `cx_session`
  cookie (Secure in production). Desk users come from `.env` (`SA_/ADMIN_/USER_EMAIL` and `_PASSWORD`).
- **RBAC:** `cx_roles`, `cx_permissions`, `cx_role_permissions`. Every module route checks `<module>.<action>`.
  sa = everything; admin gets every permission at start; user only what is granted.
- **History:** indexed by record, table and actor; it grows fastest, so plan monthly archiving at scale.
- **History (API):** `cx_activity` (who, when, what changed, the record before), written in the same transaction as the change.
  `GET /api/<module>/:uuid/history`, `POST /api/<module>/:uuid/restore`, `GET /api/activity` (activity.view).
