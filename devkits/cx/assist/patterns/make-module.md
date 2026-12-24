# Make module (real data: database + API + list + form)

`pnpm cx make module <app> <module> --fields "code:code(CL),name:text,phone:phone?,email:email?!,due:date?"`

Options: `--table <name>` (default `<app>_<module>`; use an existing table such as `cx_users`), `--desk user|admin|sa`,
`--routes` (adds `<m>.routes.ts`), `--repository` (adds `<m>.repository.ts`), `--force` (replace unedited files), `--dry-run`.

Field types: text, email, phone, number, date, textarea, password (write-only), select(a|b), and generated code(PREFIX) / code(PREFIX,yearly). Codes may set a pattern and starting number, for example `code(CRN,yearly,{prefix}{yy}-{n},start=1001)` produces `CRN26-1001`. Supported pattern tokens are `{prefix}`, `{yy}`, `{yyyy}`, and `{n}` (exactly one `{n}`). Add `?` for an optional nullable field and `!` for a unique field; combine them as `email:email?!`. Optional form blanks save as SQL `NULL`. Generated codes are read-only in forms, searchable, unique, and assigned transactionally. Default yearly codes include the current year and restart at 0001 each year. Passwords cannot be unique because they are stored as salted hashes.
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
