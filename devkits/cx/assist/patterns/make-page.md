# Make page

Use `pnpm cx make page <app> <entity> --fields "name:text,email:email,status:select(active|draft)"` to generate a typed model, sample rows, ListPage, UpsertForm, and routes. Add `--dry-run` to preview paths. Existing changed files are preserved unless `--force` is passed.
