# cx stubs

One stub file per part of a module. `cx make module` fills the `{{PLACEHOLDERS}}` and writes the files below.
An app can take its own copy: `pnpm cx stub publish <app>` → `apps/<app>/stubs/` (that copy wins; never overwritten).
`pnpm cx stub list` prints this table.

## What a module is made of

| Stub | Makes | Edit by hand? |
|---|---|---|
| module/contract.stub | `shared/<m>/<m>.contract.ts` — fields (zod), types, API path. Imported as `@<app>/shared/<m>` by api **and** web | add fields here |
| module/module.stub | `api/src/modules/<m>/<m>.module.ts` — `defineModule()`: table, desk, schema, search, behaviours | rarely |
| module/service.stub | `<m>.service.ts` — the module's own rules (override hooks) | **yes, here** |
| module/migration.stub | `<m>.migration.ts` — `createTable` (common columns are added for you) | add a new migration instead |
| module/migration-extend.stub | `<m>.migration.ts` when `--table` is used — adds only missing columns | add a new migration instead |
| module/seed.stub | `<m>.seed.ts` — 3 sample rows, runs once, development only, through the service | **yes, your sample data** |
| module/test.stub | `<m>.test.ts` — contract + permissions test | add tests |
| module/web-api.stub | `web/src/modules/<m>/api.ts` — typed client (one line, `resourceClient`) | no |
| module/list-page.stub | `list.page.tsx` — ListPage UI-301 | columns |
| module/form-page.stub | `form.page.tsx` — UpsertForm UI-401 | layout |
| module/registry.stub | `api/src/modules/index.ts` — modules, migrations, seeds | never (cx owns it) |

## What every module gets without writing code

- **Common fields** on every table: `id` (internal), `uuid` (8 letters/digits, public), `is_active`, `created_by`,
  `updated_by` (user uuid), `created_at`, `updated_at`, `deleted_at`. Never list them in `--fields`.
- **7 routes** `/api/<m>`: list · get · create · PATCH update · delete (soft) · `/:uuid/history` · `/:uuid/restore`.
- **Permissions** `<m>.view .create .update .delete .restore .export`, checked on every route. sa = all;
  admin = all (given at start); user = only what an admin grants.
- **History**: every create/update/delete/restore is written to `cx_activity` in the same transaction (who, when,
  what changed, the record before). Restore = a deleted record, or any older version (`{ "version": "<entry uuid>" }`).
- **Behaviours** (one line in the module): `hashesPassword("password")`; more come as needed.

Placeholders: APP_SLUG, ENTITY_SLUG, ENTITY_LABEL, SINGULAR_LABEL, MODEL_NAME, COMPONENT_NAME, CAMEL, TABLE, DESK,
SCHEMA_FIELDS, COLUMNS_BUILD, COLUMN_SPECS, SEARCHABLE, BEHAVIOURS, SAMPLE_INPUT, SEED_ROWS, LIST_COLUMNS, FORM_FIELDS,
INITIAL_VALUES.

## Options (`cx make module <app> <module> --fields "…" [options]`)

| Option | Effect |
|---|---|
| `--desk user\|admin\|sa` | which desk menu shows it. Access is by permissions, not by desk. Default user (/app). |
| `--table <name>` | use an existing table (e.g. `cx_users`); the migration only adds missing columns. |
| field `password` | write-only: `hashesPassword` stores `<name>_hash`, never listed or returned; blank on edit keeps the old one. |

Example (Users on the sign-in accounts): `pnpm cx make module texlabs users --table cx_users --desk admin --fields "name:text,email:email,role:select(user|admin|sa),status:select(active|inactive),password:password"`
