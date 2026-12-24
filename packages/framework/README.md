# @codexsun/framework 1.0.1

Server base for every codexsun app: env, MariaDB (Kysely), migrations, one error format, Fastify with OpenAPI
(`/openapi.json`, `/docs`), one-port web serving, and the module base (D034).

See [Private files](private-files.md) for field definitions, access and backup.

```ts
// api/src/server.ts — the whole server of an app
await startServer({
  root: new URL("../../", import.meta.url),
  migrations,
  register: (app, db) => registerPlatform(app, db, appModules),
});
```

## Layers (src/)

| Folder        | What                                                                                                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `contracts/`  | interfaces: `IRepository`, `IService`, `IBehaviour`, `IActivityLog`, `IModuleContext`, `Actor`                                                                                       |
| `database/`   | connection, migrations (up/down, batches, rollback), `createTable` / `extendTable` (common columns added), `column.*` helpers, table prefix, `uid()` (8-char ids), database commands |
| `module/`     | `defineModule()`, `Repository`, `Service` (hooks), custom `routes` and `repository` options                                                                                          |
| `behaviours/` | one-line reusable logic: `hashesPassword("password")`                                                                                                                                |
| `http/`       | app, `HttpError`, health, the 7 routes of every module (`registerCrudRoutes`)                                                                                                        |
| `security/`   | `hashPassword` / `verifyPassword` (scrypt)                                                                                                                                           |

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

## Built for size (ERP scale)

- **Writes:** one short READ COMMITTED transaction (`inTransaction`), retried automatically on deadlock or lock-wait
  timeout. Every update, delete and restore locks its row first (`Repository.lock`, `SELECT … FOR UPDATE`), always in
  the same order (record, then history line): no lost changes, a true "before" in history, no lock cycles.
- **Your code:** custom routes and repositories that write use `inTransaction(db, async (trx) => …)` too. Keep it short:
  lock first, write, finish — no emails or HTTP calls inside (they would repeat on a retry).
- **Reads:** offset paging for screens; `?cursor=first` → `next_cursor` for very large tables (exports, sync): no count,
  page 10 000 as fast as page 1. Link columns (`column.reference`) are indexed for you.
- **Pool:** `DB_POOL` in `.env` (default 10 per server).
- **Later, when a table passes millions of rows:** FULLTEXT search instead of `LIKE %…%`; archive `cx_activity` by
  month (partition) — it grows fastest; index the columns people sort by.

Tested (23 Dec 2026): 200 creates, 100 edits of one record, update/delete/restore storms, 300 reads during 50 writes —
no errors, history an unbroken chain; a forced deadlock is retried with no work lost.

## Migrations: up, down, batches (Laravel style, D037)

- A migration is `{ up, down }`: `createTable` ↔ `dropTable`, `extendTable` ↔ `dropColumns`. cx writes both for you.
  An old plain function still runs but cannot be rolled back; rollback then stops before undoing anything.
- `cx_migrations` keeps `name`, `batch`, `ran_at`. Each run is one batch.
- From the app folder: `pnpm db migrate | status | rollback [--step N] | fresh | prefix <xx|none>`
  (or from the root: `pnpm cx migrate <app>`, `migrate:status`, `migrate:rollback`, `migrate:fresh`, `db:prefix`).
- Production: rollback and prefix need `--force`; fresh never runs. MariaDB commits table changes at once, so
  `down` is the real way back — keep it correct.

## Table prefix (D037)

- `DB_PREFIX` in `.env`: 2–3 letters + `_` (`tl_` texlabs, `tc_` tconnect), or empty for plain names. `cx_` is the
  platform's and never changes.
- Code always uses the plain name (`table: "orders"`); the framework adds the prefix at runtime
  (`physicalTable("orders")` → `tl_orders`). History keeps the plain name, so renaming never breaks it.
- Your own queries: `repo.table` is the real name, `repo.name` the plain one.
- Change later: `pnpm cx db:prefix <app> tc` renames the tables and their indexes and saves the new prefix.
