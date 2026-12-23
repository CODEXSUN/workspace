# @codexsun/contracts · 1.0.1

Types and rules shared by **server and web**, so both sides use one definition:
common record fields (`BaseRecord`, `defineSchema`), lists, errors, auth user and roles, permissions, activity.

No server code here — safe to import in the browser. Each app's own module contracts live in `apps/<app>/shared/`.
