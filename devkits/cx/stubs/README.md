# cx stubs

One stub file per part of a module. `cx make module` fills the `{{PLACEHOLDERS}}` and writes the files below.
An app can take its own copy: `pnpm cx stub publish <app>` → `apps/<app>/stubs/` (that copy wins; never overwritten).
`pnpm cx stub list` prints this table.

## What a module is made of

| Stub                         | Makes                                                                                                            | Edit by hand?               |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------- |
| module/contract.stub         | `shared/<m>/<m>.contract.ts` — fields (zod), types, API path. Imported as `@<app>/shared/<m>` by api **and** web | add fields here             |
| module/module.stub           | `api/src/modules/<m>/<m>.module.ts` — `defineModule()`: table, desk, schema, search, behaviours                  | rarely                      |
| module/service.stub          | `<m>.service.ts` — the module's own rules (override hooks)                                                       | **yes, here**               |
| module/migration.stub        | `<m>.migration.ts` — `{ up: createTable, down: dropTable }` (common columns added; plain table name)             | add a new migration instead |
| module/migration-extend.stub | `<m>.migration.ts` when `--table` is used — adds only missing columns; down does nothing (owner's table)          | add a new migration instead |
| module/seed.stub             | `<m>.seed.ts` — 3 sample rows, runs once, development only, through the service                                  | **yes, your sample data**   |
| module/routes.stub           | `<m>.routes.ts` with `--routes` — extra routes (e.g. a user's teams), made once                                  | **yes, yours**              |
| module/repository.stub       | `<m>.repository.ts` with `--repository` — your own queries (Kysely or SQL), made once                            | **yes, yours**              |
| module/test.stub             | `<m>.test.ts` — contract + permissions test                                                                      | add tests                   |
| module/web-api.stub          | `web/src/modules/<m>/api.ts` — typed client (one line, `resourceClient`)                                         | no                          |
| module/list-page.stub        | `list.page.tsx` — ListPage UI-301                                                                                | columns                     |
| module/form-page.stub        | `form.page.tsx` — UpsertForm UI-401                                                                              | layout                      |
| module/registry.stub         | `api/src/modules/index.ts` — modules, migrations, seeds                                                          | never (cx owns it)          |

## Levels: take over only what you need

Start at level 1. Go down a level only when the one above cannot do it. Each level keeps everything above it working
(permissions, history, transactions).

| Level         | Where                                                                                      | Use it for                                                                                                                                       |
| ------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. Definition | `<m>.module.ts` — `defineModule({ … })`                                                    | table, desk, search columns, behaviours. Most modules stop here.                                                                                 |
| 2. Rules      | `<m>.service.ts` — override `beforeCreate` / `beforeUpdate` / `beforeDelete` / `afterSave` | checks, defaults, "still in use" — runs inside the transaction. Has `this.repo` and `this.db`.                                                   |
| 3. Routes     | `<m>.routes.ts` (`--routes`)                                                               | new endpoints: `app.get/post(…, { preHandler: can("view") })`; `can("<m>.<new>")` makes a new permission. Gets `service`, `repo`, `db`, `actor`. |
| 4. Queries    | `<m>.repository.ts` (`--repository`)                                                       | your own queries: `this.db.selectFrom(this.table)…`, `this.toRecord(row)`.                                                                       |
| 5. Raw SQL    | anywhere you have `db`                                                                     | `sql\`…\`.execute(db)`from`@codexsun/framework` — for reports and anything special.                                                              |

Files made at levels 3 and 4 are created once and never replaced; regenerating the module keeps them wired.
Example of levels 3 + 4 in use: `apps/texlabs/api/src/modules/users/users.routes.ts` (`/api/users/stats`, `reset-password`).

## Locked (D035)

This is the only module pattern. AI and people make modules with `cx make module`, change tables with
`cx make migration <app> <m> <name>`, and keep `pnpm cx check <app>` green. The rules: `apps/<app>/assist/AGENT.md`.
A rule may be skipped on one line only, with a reason: `// cx-allow: <reason>`.

## What every module gets without writing code

The `--fields` list accepts `image`, `images(max=10)` and `file` for optional private
uploads. Do not add `?` or `!` to these types. Use `decimal(10,7)` for a fixed-precision
number, or `decimal(10,7)?` for a nullable one. These types also work in `--line-of` modules.

- **Common fields** on every table: `id` (internal), `uuid` (8 letters/digits, public), `is_active`, `created_by`,
  `updated_by` (user uuid), `created_at`, `updated_at`, `deleted_at`. Never list them in `--fields`.
- **7 routes** `/api/<m>`: list · get · create · PATCH update · delete (soft) · `/:uuid/history` · `/:uuid/restore`.
- **Permissions** `<m>.view .create .update .delete .restore .export`, checked on every route. sa = all;
  admin = all (given at start); user = only what an admin grants.
- **History**: every create/update/delete/restore is written to `cx_activity` in the same transaction (who, when,
  what changed, the record before). Restore = a deleted record, or any older version (`{ "version": "<entry uuid>" }`).
- **Behaviours** (one line in the module): `hashesPassword("password")`; more come as needed.

Placeholders: APP_SLUG, ENTITY_SLUG, ENTITY_LABEL, SINGULAR_LABEL, MODEL_NAME, COMPONENT_NAME, CAMEL, TABLE, DESK,
REPOSITORY_IMPORT, REPOSITORY_OPTION, ROUTES_IMPORT, ROUTES_OPTION, SCHEMA_FIELDS, COLUMNS_BUILD, COLUMN_SPECS, SEARCHABLE, BEHAVIOURS, SAMPLE_INPUT, SEED_ROWS, LIST_COLUMNS, FORM_FIELDS,
INITIAL_VALUES.

## Fields and options (`cx make module <app> <module> --fields "…" [options]`)

Use `?` for an optional field and `!` for a unique field. Markers can combine (`email:email?!`). Blank optional values are accepted by the contract and stored as `NULL`; optional inputs are not required in the generated form. `code(PREFIX)` and `code(PREFIX,yearly)` are generated, read-only, unique codes; for example `code:code(CL)` yields `CL-0001`, and `code:code(CRN,yearly)` yields `CRN-2026-0001`. A pattern and starting number are supported: `code:code(CRN,yearly,{prefix}{yy}-{n},start=1001)` yields `CRN26-1001`. Patterns support `{prefix}`, `{yy}`, `{yyyy}`, and exactly one `{n}`. A shared row-locked `cx_sequences` counter prevents repeats after deletion and under concurrent saves. Passwords cannot be unique because their stored hashes are salted.

| Option                   | Effect                                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `--desk user\|admin\|sa` | which desk menu shows it. Access is by permissions, not by desk. Default user (/app).                         |
| `--table <name>`         | use an existing table (e.g. `cx_users`); the migration only adds missing columns.                             |
| `--routes`               | adds `<m>.routes.ts` (level 3). Kept on regenerate.                                                           |
| `--repository`           | adds `<m>.repository.ts` (level 4). Kept on regenerate.                                                       |
| field `password`         | write-only: `hashesPassword` stores `<name>_hash`, never listed or returned; blank on edit keeps the old one. |

Example (Users on the sign-in accounts): `pnpm cx make module texlabs users --table cx_users --desk admin --fields "name:text,email:email,role:select(user|admin|sa),status:select(active|inactive),password:password"`

module/migration-change.stub (`cx make migration`): `{ up: extendTable(columns), down: dropColumns(columns) }`. cx check fails a migration without `down`.
