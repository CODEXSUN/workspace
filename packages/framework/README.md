# @codexsun/framework 1.0.1

Server base for every codexsun app: env, MariaDB (Kysely), migrations, one error format, Fastify with OpenAPI
(`/openapi.json`, `/docs`), one-port web serving, and the module base (D034).

```ts
// api/src/server.ts — the whole server of an app
await startServer({
  root: new URL("../../", import.meta.url),
  migrations,
  register: (app, db) => registerPlatform(app, db, appModules),
});
```

## Layers (src/)

| Folder        | What                                                                                                                   |
| ------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `contracts/`  | interfaces: `IRepository`, `IService`, `IBehaviour`, `IActivityLog`, `IModuleContext`, `Actor`                         |
| `database/`   | connection, migrations, `createTable` / `extendTable` (common columns added), `column.*` helpers, `uid()` (8-char ids) |
| `module/`     | `defineModule()`, `Repository`, `Service` (hooks), custom `routes` and `repository` options                            |
| `behaviours/` | one-line reusable logic: `hashesPassword("password")`                                                                  |
| `http/`       | app, `HttpError`, health, the 7 routes of every module (`registerCrudRoutes`)                                          |
| `security/`   | `hashPassword` / `verifyPassword` (scrypt)                                                                             |

## A module, smallest form

```ts
export const usersModule = defineModule<User>({
  name: "users",
  table: "cx_users",
  label: "User",
  desk: "admin",
  schema: UserSchema,
  searchable: ["name", "email"],
  behaviours: [hashesPassword("password")],
});
```

Levels (take over only what you need): definition → service hooks → `routes` → own `repository` → raw `sql`.
Full guide: `devkits/cx/stubs/README.md`. Agent notes: [assist/AGENT.md](assist/AGENT.md).
