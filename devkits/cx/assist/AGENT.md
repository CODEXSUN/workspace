# cx generator — agent guide

Run from C:\workspace with `pnpm cx`. Full walkthrough: mcp/docs/05-tools/new-app.md.

| Command                                                     | Does                                                                                          |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `pnpm cx make app <app> --port N [--logo <folder>]`         | a standalone app: server + web + public site + login + 3 desks + settings                     |
| `pnpm cx make module <app> <entity> --fields "name:text,…"` | **real module**: table, API, list + form wired to it ([make-module](patterns/make-module.md)) |
| `pnpm cx make page <app> <entity> --fields "name:text,…"`   | a list + form with sample data only (mock-ups)                                                |
| `pnpm cx make migration <app> <module> <name>`              | the only way to change a module's table later (`migrations/NNN_<name>.ts`, listed for you)    |
| `pnpm cx migrate <app>` · `migrate:status` · `migrate:rollback [--step N]` · `migrate:fresh` | run / list / undo migrations (Laravel style); fresh is dev only |
| `pnpm cx db:prefix <app> <xx\|none>` | rename the app's tables to a new prefix (`tl_`) and save it in .env and cx.app.json |
| `pnpm cx check <app>`                                       | fails if any module breaks the LOCKED pattern (D035); run before every commit                 |
| `pnpm cx ui find <ID or name>`                              | where a ui part lives and how to wire it                                                      |
| `pnpm cx list`                                              | every ui part with its ID                                                                     |

Field modifiers: suffix `?` for nullable/optional and `!` for unique (`email:email?!`). Real modules also support `code(PREFIX)` and `code(PREFIX,yearly)` for read-only automatic identifiers; see [make-module](patterns/make-module.md).

Use `yesno` or `bool` for a switch, `ticks(module)` for selected codes from another module, and
`lines(module,min=N,max=N)` for ordered child records. Create the parent first, then make each
child with `--line-of <parent>`. See the [request and samples example](../README.md#parent-forms).
Run `pnpm cx check <app>` after generating the full tree.

Use `--tabs "Request:client,received_on;Samples:samples" --columns 2` on
`cx make module` to generate form sections. Fields outside tabs appear in General.
Use UpsertForm's tabs option. Do not wrap it in Tabs, NavTabs or AnimatedTabs.

Flags: `--dry-run` (preview), `--force` (refresh template files). Kept on re-run: logos, `web/src/data/quotes.json`, `web/src/generated/routes.tsx`.
Templates: `templates/app/` (the app) and `templates/page/` (list + form). After a template change, `make app <app> --force` replaces only files still exactly as cx wrote them (tracked in `apps/<app>/.cx/generated.json`); files edited in the app are kept and listed.
Ports are checked: 1024–65535, not browser-blocked, not reserved (3400, 5000, 5020, 5040, 5500, …), not used by another app (or its port+1).
Skills: [SKILLS.md](SKILLS.md).
