# @codexsun/platform 1.0.1

Platform services for every codexsun app: users, sessions and sign-in (tenancy comes later).

```ts
import { startServer } from "@codexsun/framework";
import { platformMigrations, registerPlatform } from "@codexsun/platform";
await startServer({ root, migrations: platformMigrations, register: registerPlatform });
```

API: `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`. Session token in an httpOnly cookie (`cx_session`, Secure in production).
Default desk users come from `.env` (`SA_/ADMIN_/USER_EMAIL` and `_PASSWORD`); existing users are never changed.

Role guard: `requireUser(db)` (signed in) or `requireUser(db, ["admin", "sa"])` as a route preHandler; sets `request.user`.
