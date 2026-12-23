# cx stubs

One stub file per part of a module. `cx make module` fills the `{{PLACEHOLDERS}}` and writes the files below.
An app can take its own copy: `pnpm cx stub publish <app>` → `apps/<app>/stubs/` (that copy wins; never overwritten).
`pnpm cx stub list` prints this table.

| Stub | Makes | Edit by hand? |
|---|---|---|
| module/schema.stub | `api/src/modules/<m>/<m>.schema.ts` — fields (zod), the only place fields live | rarely |
| module/migration.stub | `<m>.migration.ts` — the table `<app>_<m>` | add a new migration instead |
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
