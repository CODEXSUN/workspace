import { appRoot, runDatabaseCommand } from "@codexsun/framework";
import { migrations } from "./migrations.ts";

// Database tools (Laravel style). From this folder: pnpm db migrate | status | rollback [--step N] | fresh | prefix <xx|none>
// From the workspace root: pnpm cx migrate <app> (and migrate:status, migrate:rollback, migrate:fresh, db:prefix).
await runDatabaseCommand({ root: appRoot(import.meta.url), migrations });
