# Make app

`pnpm cx make app <app> --port <N> [--logo <designer folder>]`

Creates `apps/<app>/` with:

- `api/src/server.ts` → `startServer({ root })` (one port for API + web, `/api/health`, `/docs`)
- `web/src/` → app router: public site (`site/`), `/login`, desks `/app` `/admin` `/sa` (`desks/`), Settings, Overview
- `web/src/public/logo/` → logo.svg, logo-dark.svg, favicon.svg from `designer/<app>` (custom) or `designer/cx` (default)
- `.env.example` → `APP_NAME`, `PORT`, `DB_NAME=<app>_dev`, dev desk logins
- `README.md`, `assist/` (AGENT, SKILLS, patterns, CHANGELOG), `cx.app.json`

After: copy `.env.example` to `.env`, fill DB login, `pnpm install`, then `pnpm build && pnpm start`.
Ports: next free 5080, 5090, …; never 5040 or browser-blocked ports.
