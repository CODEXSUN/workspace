# {{APP_NAME}} agent guide

Standalone codexsun app: one server, one database, one port. Made by `pnpm cx make app`.

Run: copy `.env.example` to `.env` (fill DB login) → `pnpm install` → `pnpm build && pnpm start`.
Dev with watch: `pnpm dev`. Before every commit: `pnpm check` (pattern) · `pnpm typecheck` · `pnpm test`.

| Where | What |
|---|---|
| `shared/<m>/<m>.contract.ts` | each module's fields (`field.*`), types, API path — used by api and web |
| `api/src/modules/<m>/` | each module's server side (made by cx; see the lock below) |
| `api/src/server.ts` | server (`startServer` + `registerPlatform(app, db, appModules)`); no routes here |
| `web/src/app.tsx` | routes: public site, `/login`, desks |
| `web/src/site/` | public pages (Home, About, Contact, Terms, Privacy) |
| `web/src/desks/<desk>/menu.ts` | each desk's menu (`/app`, `/admin`, `/sa`) |
| `web/src/modules/<m>/` | each module's list, form and typed API client |
| `web/src/data/quotes.json` · `web/src/public/logo/` | Overview quotes · logos and favicon |
| `.env` | `APP_NAME`, `PORT`, `DB_*`, dev desk logins (never committed) |

## Module pattern — LOCKED (D034, D035)

Follow this pattern only. Never invent another structure, file name, base class or folder. Changes need sundar's yes.

1. **Make, never hand-write:** a new module only with `pnpm cx make module <app> <m> --fields "…" [--desk] [--routes] [--repository]`. Fields may use `?` for optional, `!` for unique, and `code(PREFIX[,yearly])` for generated identifiers.
   A table change later only with `pnpm cx make migration <app> <m> <name>`. Every migration has `up` and `down`.
   Tables use plain names (`orders`); the prefix (`DB_PREFIX`, e.g. `tl_`) is added for you. Propose each module to sundar first.
2. **Where your code goes**, from the top, going down only when the level above cannot do it:
   `<m>.module.ts` (definition) → `<m>.service.ts` (rules in hooks) → `<m>.routes.ts` (extra endpoints, each with
   `preHandler: can("…")`) → `<m>.repository.ts` (own queries) → raw `sql`. No other files in a module folder.
3. **Fields** only in the contract, only with `field.*`; columns only with `column.*` in `createTable`/`extendTable`.
   Never write the common fields (id, uuid, is_active, created_by, updated_by, created_at, updated_at, deleted_at).
4. **Writes** only through the service (that is what records history and checks permissions); never `insertInto` /
   `updateTable` / `deleteFrom` in a service or routes file.
5. **Web pages** use only `@codexsun/ui/web`, `@codexsun/contracts`, `@{{APP_SLUG}}/shared/<m>` and the module's `api.ts`
   (no `fetch`). Never edit `api/src/modules/index.ts` or `web/src/generated/routes.tsx` — cx owns them.
6. **Exceptions** only on one line with a reason a reviewer can read: `// cx-allow: <reason>`. `pnpm check` lists them.

`pnpm check` (= `pnpm cx check <app>`) fails on any break of rules 1–5. Guide with examples: `devkits/cx/stubs/README.md`.
UI parts: [SKILLS.md](SKILLS.md) · Standard: mcp/docs/04-standards/coding-standard.md

## Print pages

Export a default component from `web/src/modules/<module>/print.page.tsx` with
an `id: string` prop. Render it with `PrintLayout` and `PrintSheet` from
`@codexsun/ui/web`. The signed-in route is `/print/<module>/<id>`.
Use the shared print components for fields, tables and signatures.
