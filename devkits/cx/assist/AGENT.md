# cx generator — agent guide

Run from C:\workspace with `pnpm cx`. Full walkthrough: mcp/docs/05-tools/new-app.md.

| Command | Does |
|---|---|
| `pnpm cx make app <app> --port N [--logo <folder>]` | a standalone app: server + web + public site + login + 3 desks + settings |
| `pnpm cx make page <app> <entity> --fields "name:text,…"` | a records list + form in the user desk |
| `pnpm cx ui find <ID or name>` | where a ui part lives and how to wire it |
| `pnpm cx list` | every ui part with its ID |

Flags: `--dry-run` (preview), `--force` (refresh template files). Kept on re-run: logos, `web/src/data/quotes.json`, `web/src/generated/routes.tsx`.
Templates: `templates/app/` (the app) and `templates/page/` (list + form). Change the template, then re-run `make app --force` on each app.
Skills: [SKILLS.md](SKILLS.md).
