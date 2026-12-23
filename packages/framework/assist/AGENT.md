# framework — agent notes

- Runs as TypeScript directly on Node 26 (no build). Imports use `.ts` extensions.
- Scope now: env, database, migrations, errors, app. Module base classes are in src/base (BaseRepository, BaseService, registerCrudRoutes, createBaseTable).
- Never put app logic here. Apps import from `@codexsun/framework` only.
