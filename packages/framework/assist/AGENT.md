# framework — agent notes

- Runs as TypeScript directly on Node 26 (no build). Imports use `.ts` extensions. Only `src/index.ts` is public.
- Every table: `createTable(db, name, [column.text("code"), …])` or `extendTable` for a table owned elsewhere.
  Never add the common columns yourself (id, uuid, is_active, created_by, updated_by, created_at, updated_at, deleted_at).
- Every module: `defineModule()`. Rules go in the module's `Service` subclass (hooks), not in routes.
- All changes go through the service so history (cx_activity) and permissions apply. Raw `db` writes skip history: avoid.
- Never put app logic here.
