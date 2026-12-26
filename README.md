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
