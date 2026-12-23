# {{APP_NAME}} agent guide

Standalone codexsun app: one server, one database, one port. Made by `pnpm cx make app`.

Run: copy `.env.example` to `.env` (fill DB login) → `pnpm install` → `pnpm build && pnpm start`.
Dev with watch: `pnpm dev`. Check: `pnpm typecheck`.

| Where | What |
|---|---|
| `api/src/server.ts` | server (`startServer` from @codexsun/framework); add routes in `register(app, db)` |
| `web/src/app.tsx` | routes: public site, `/login`, desks |
| `web/src/site/` | public pages (Home, About, Contact, Terms, Privacy) |
| `web/src/desks/<desk>/menu.ts` | each desk's menu (`/app`, `/admin`, `/sa`) |
| `web/src/data/quotes.json` | Overview quotes (edit freely) |
| `web/src/public/logo/` | logos and favicon |
| `.env` | `APP_NAME`, `PORT`, `DB_*`, dev desk logins (never committed) |

Rules: import only @codexsun/framework and @codexsun/ui/web; propose each module to sundar before building it.
UI parts: [SKILLS.md](SKILLS.md) · Standard: mcp/docs/04-standards/coding-standard.md
