# Make page

`pnpm cx make page <app> <entity> --fields "name:text,email:email,status:select(active|draft)"`

Field types: text, email, phone, number, date, textarea, select(a|b). Add `?` for an optional field. `!` is enforced as a unique database constraint only for real modules. Generated `code(PREFIX)` fields require a real module.
Writes `web/src/generated/entities/<entity>/` (model, list.page, form.page) and updates `generated/routes.tsx`.
The page shows in the user desk menu; links stay inside the desk (`/app/<entity>`, `/app/<entity>/new`).
Uses ListPage (UI-301) and UpsertForm (UI-401); width comes from the shell. Sample data only (no API yet).
