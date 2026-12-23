# cx stubs

One stub file per part of a module. `cx make module` fills the `{{PLACEHOLDERS}}` and writes the files below.
An app can take its own copy: `pnpm cx stub publish <app>` → `apps/<app>/stubs/` (that copy wins; never overwritten).
`pnpm cx stub list` prints this table.

| Stub | Makes | Edit by hand? |
|---|---|---|
| module/schema.stub | `api/src/modules/<m>/<m>.schema.ts` — fields (zod), the only place fields live | rarely |
| module/migration.stub | `<m>.migration.ts` — creates the table `<app>_<m>` | add a new migration instead |
| module/migration-extend.stub | `<m>.migration.ts` when `--table` is used — adds only missing columns to that table | add a new migration instead |
| module/seed.stub | `<m>.seed.ts` — 3 sample rows, runs once, development only, through the service | **yes, your sample data** |
| module/repo.stub | `<m>.repo.ts` — DB access (BaseRepository) | rarely |
| module/service.stub | `<m>.service.ts` — business rules (BaseService hooks) | **yes, here** |
| module/routes.stub | `<m>.routes.ts` — `/api/<m>` CRUD + OpenAPI | rarely |
| module/test.stub | `<m>.test.ts` — schema test | add tests |
| module/web-api.stub | `web/src/modules/<m>/api.ts` — calls the API | no |
| module/list-page.stub | `list.page.tsx` — ListPage UI-301 | columns |
| module/form-page.stub | `form.page.tsx` — UpsertForm UI-401 | layout |
| module/registry.stub | `api/src/modules/index.ts` — all modules + migrations | never (cx owns it) |

Placeholders: ENTITY_SLUG, ENTITY_LABEL, SINGULAR_LABEL, MODEL_NAME, COMPONENT_NAME, CAMEL, TABLE, SCHEMA_FIELDS,
COLUMNS_BUILD, SEARCHABLE, SAMPLE_INPUT, LIST_COLUMNS, FORM_FIELDS, INITIAL_VALUES.

## Options (`cx make module <app> <module> --fields "…" [options]`)

| Option | Effect |
|---|---|
| `--desk user\|admin\|sa` | which desk menu shows it; the API guard follows (admin = admin + sa, sa = sa only). Default user (/app). |
| `--table <name>` | use an existing table (e.g. `cx_users`); no migration is made. |
| field `password` | write-only: hashed into `<name>_hash` by the service, never listed or returned; blank on edit keeps the old one. |

Example (Users on the sign-in accounts): `pnpm cx make module texlabs users --table cx_users --desk admin --fields "name:text,email:email,role:select(user|admin|sa),status:select(active|inactive),password:password"`
