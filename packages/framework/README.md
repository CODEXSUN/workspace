# @codexsun/framework 1.0.1

Server base for every codexsun app: env, MariaDB (Kysely), migrations, one error format, Fastify app with OpenAPI (`/openapi.json`, `/docs`) and one-port web serving.

```ts
import { createApp, loadEnv } from "@codexsun/framework";
const env = loadEnv();
const app = await createApp({ env, name: "tconnect", version: "1.0.1", webDist });
```

More: [assist/AGENT.md](assist/AGENT.md)
