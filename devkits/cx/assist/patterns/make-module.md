# Make module (real data: database + API + list + form)

`pnpm cx make module <app> <entity> --fields "code:text,customer:text,received_on:date,status:select(received|testing|done),notes:textarea"`

Field types: text, email, phone, number, date, textarea (optional), select(a|b). All others are required.

Writes 9 files (edit mostly `service.ts`):

| Where                | File               | What                                                                                                   |
| -------------------- | ------------------ | ------------------------------------------------------------------------------------------------------ |
| api/src/modules/<m>/ | `<m>.schema.ts`    | zod fields — the only place fields are defined; web form uses the same schema                          |
|                      | `<m>.migration.ts` | table `<app>_<m>` (app-unique, stack-ready) with id, uuid, timestamps, soft delete                     |
|                      | `<m>.repo.ts`      | `BaseRepository`: paging, search, sort, uuid lookup, soft delete                                       |
|                      | `<m>.service.ts`   | `BaseService`: validation + hooks (beforeCreate, beforeUpdate, afterCreate, …) — your business rules   |
|                      | `<m>.routes.ts`    | `/api/<m>`: list, get, create, update, delete; signed-in only (`requireUser(db, ["admin"])` for roles) |
|                      | `<m>.test.ts`      | schema tests (`pnpm test`)                                                                             |
| web/src/modules/<m>/ | `api.ts`           | typed client; server field errors → form errors                                                        |
|                      | `list.page.tsx`    | ListPage with loading skeleton, retry, delete                                                          |
|                      | `form.page.tsx`    | UpsertForm, same schema checks before sending, create / edit                                           |

Also updates `api/src/modules/index.ts` (migrations `101_…`, routes) and `web/src/generated/routes.tsx` (user desk menu).
Restart the server once to run the new migration. Re-running with `--force` keeps files you edited.
Dates: the API uses `yyyy-MM-dd`; people type `dd-MM-yyyy` in the date picker.
