# @codexsun/framework 1.0.1

Server base for every codexsun app: env, MariaDB (Kysely), migrations, one error format, Fastify app with OpenAPI (`/openapi.json`, `/docs`) and one-port web serving.

```ts
import { createApp, loadEnv } from "@codexsun/framework";
const env = loadEnv();
const app = await createApp({ env, name: "tconnect", version: "1.0.1", webDist });
```

More: [assist/AGENT.md](assist/AGENT.md)

## Module base (used by `pnpm cx make module`)

- `createBaseTable(db, name, build)` — id, uuid, created_at, updated_at, deleted_at + your columns
- `BaseRepository` — list (page, search, sort), findByUuid, create, update, soft delete; hides `id`
- `BaseService` — validates with the zod schema; hooks beforeCreate / afterCreate / beforeUpdate / afterUpdate / beforeDelete; partial updates change only the fields sent
- `registerCrudRoutes(app, { path, tag, service, schema, guard })` — GET list, GET :uuid, POST, PATCH, DELETE with OpenAPI
