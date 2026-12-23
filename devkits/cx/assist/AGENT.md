# cx generator — agent guide

Run from C:\workspace with `pnpm cx`. Full walkthrough: mcp/docs/05-tools/new-app.md.

| Command | Does |
|---|---|
| `pnpm cx make app <app> --port N [--logo <folder>]` | a standalone app: server + web + public site + login + 3 desks + settings |
| `pnpm cx make page <app> <entity> --fields "name:text,…"` | a records list + form in the user desk |
| `pnpm cx ui find <ID or name>` | where a ui part lives and how to wire it |
| `pnpm cx list` | every ui part with its ID |

Flags: `--dry-run` (preview), `--force` (refresh template files). Kept on re-run: logos, `web/src/data/quotes.json`, `web/src/generated/routes.tsx`.
Templates: `templates/app/` (the app) and `templates/page/` (list + form). After a template change, `make app <app> --force` replaces only files still exactly as cx wrote them (tracked in `apps/<app>/.cx/generated.json`); files edited in the app are kept and listed.
Ports are checked: 1024–65535, not browser-blocked, not reserved (3400, 5000, 5020, 5040, 5500, …), not used by another app (or its port+1).
Skills: [SKILLS.md](SKILLS.md).
