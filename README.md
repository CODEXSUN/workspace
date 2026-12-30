# CodexSun workspace

**New developer?** Windows: `git clone https://github.com/CODEXSUN/workspace C:\workspace` then `powershell -ExecutionPolicy Bypass -File C:\workspace\tools\setup\windows\setup.ps1 -Profile tconnect`.
Linux/WSL: `bash ~/workspace/tools/setup/linux/setup.sh --profile tconnect`. Full guide: [mcp/docs/05-tools/onboarding.md](mcp/docs/05-tools/onboarding.md).

Shared workspace for the UI package, its gallery, and the coditz/dootz worker workflow. Start with [mcp/docs/index.md](mcp/docs/index.md). Current path is `C:\workspace`; `D:\workspace` is an old backup. All development happens in worktrees under `C:\workspace\worktree\<name>` (`pnpm worktree add <name>`); the main checkout stays clean on `main`.

## Folders

- `packages/ui` - shared React UI package.
- `devkits/uiux` - development gallery.
- `devkits/coditz` - task board API and web app; nested repository.
- `devkits/dootz` - worker messenger and relay; nested repository.
- `mcp/docs` - project standards and source of truth; nested repository.

## Install

Use Node 26 and pnpm 12. From the workspace root run `pnpm install`. For the nested coditz and dootz repos, install from their folders when needed. Never commit `.env` files or tokens.

## Run and check

- UI package watcher: `pnpm --filter @codexsun/ui dev` (builds the library in watch mode).
- UI gallery: `pnpm uiux`.
- Coditz API/web: from `devkits/coditz`, use `pnpm dev:api` and `pnpm dev:web` (configure a local `.env` first).
- Dootz relay: from `devkits/dootz`, use `pnpm exec tsx src/cli.ts relay`; set up URL and relay token first.
- Root checks: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`.

See each package README for environment and test details.

## Finish a task and release it

Workers put one `assist/changes/T<n>.md` file in the task branch with `Title`, `Database: Yes|No`, and a `Points` bullet list. For a database change, include `Migration` and `Existing data` lines. Workers do not edit release versions, README version text, or changelogs.

Before reporting, run `pnpm ready --report report.md` from the workspace root, or `pnpm ready <repo-path> --report report.md` for a nested repository or a repository with its own remote. It requires clean task worktrees, takes in the newest tracked main, checks merge-tree against other task worktrees with change files, scans changed files for secrets, then runs the shared UI build when present, typecheck, changed tests when the repo runner supports them (otherwise the full tests), and build. The output is the report check block. A red item means the branch is not ready to report.

Only Sutra, Ara, or Zley run `pnpm accept <repo-path> <task-commit>` from that repository's clean `main` checkout, with `CODEXSUN_RELEASE_APPROVER` set to their own name. Accept fast-forwards only, consumes the task change file, assigns the next version and release reference, writes the changelog entry, runs the version check, and asks before a normal push. It never force-pushes. Release writers share a lock across linked worktrees. If the push is declined or rejected, the checked release commit stays local for the lead to review or retry.
