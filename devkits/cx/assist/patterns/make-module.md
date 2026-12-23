# Make module (real data: database + API + list + form)

`pnpm cx make module <app> <module> --fields "code:text,customer:text,ordered_on:date,status:select(open|done),notes:textarea"`

Options: `--table <name>` (default `<app>_<module>`; use an existing table such as `cx_users`), `--desk user|admin|sa`,
`--routes` (adds `<m>.routes.ts`), `--repository` (adds `<m>.repository.ts`), `--force` (replace unedited files), `--dry-run`.

Field types: text, email, phone, number, date, textarea (optional), password (write-only), select(a|b). All others are required.
Never list the common fields (id, uuid, is_active, created_by, updated_by, created_at, updated_at, deleted_at): they are added for you.

| Where                | File                                         | What                                                                                    |
| -------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------- |
| shared/<m>/          | `<m>.contract.ts`                            | `field.*` rules, select lists as consts, types, API path — the only place fields live   |
| api/src/modules/<m>/ | `<m>.module.ts`                              | `defineModule({ name, table, label, desk, schema, searchable, behaviours })`            |
|                      | `<m>.service.ts`                             | your rules (hooks: beforeCreate, beforeUpdate, beforeDelete, afterSave); empty at start |
|                      | `<m>.migration.ts`                           | `createTable(db, table, [column.*])` — reuses the contract's select lists               |
|                      | `<m>.seed.ts` · `<m>.test.ts`                | 3 sample rows (dev) · contract + permission tests (`pnpm test`)                         |
|                      | `<m>.routes.ts` · `<m>.repository.ts`        | optional (`--routes`, `--repository`); made once, never replaced                        |
| web/src/modules/<m>/ | `api.ts` · `list.page.tsx` · `form.page.tsx` | typed client (`resourceClient`) · ListPage · UpsertForm with the same rules             |

Every module gets with no code: 7 routes (list, get, create, PATCH, delete, history, restore), permissions
`<m>.view/create/update/delete/restore/export` on every route, and history in `cx_activity`.
Also updates `api/src/modules/index.ts` (modules, migrations, seeds) and `web/src/generated/routes.tsx` (desk menu).
Restart the server once to run the new migration. Re-running is safe: output is formatted by Biome first, files you edited are kept.
Levels and examples: `devkits/cx/stubs/README.md`.
