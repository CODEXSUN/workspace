# framework — agent notes

- Runs as TypeScript directly on Node 26 (no build). Imports use `.ts` extensions.
- Scope now: env, database, migrations, errors, app. Base classes (repository/service/controller) and traits come with the first module, after owner approval.
- Never put app logic here. Apps import from `@codexsun/framework` only.
