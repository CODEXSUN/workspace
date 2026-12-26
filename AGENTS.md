# Worker rules

1. Read mcp/docs/index.md first and only open docs named by your task.
2. **Develop only in a worktree:** `C:\workspace\worktree\<name>` (cxserver, texlabs, tconnect …), on branch `worktree/<name>`.
   Create one with `pnpm worktree add <name>` from C:\workspace. Never edit the main checkout C:\workspace directly. Touch only assigned files.
3. Never expose or commit secrets; do not edit .env into tracked files.
4. Run the checks named by the task. Report with Changes / Commit / Checks / Assumptions / Open, including failures and remaining work.
5. Do not write files from PowerShell.
6. **Modules follow the LOCKED pattern** (D035) in `apps/<app>/assist/AGENT.md`: make them only with `pnpm cx make module` /
   `pnpm cx make migration`, never invent files or structure, and `pnpm check` must pass before you commit.
