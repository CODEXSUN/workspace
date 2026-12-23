# contracts — agent notes

- Browser-safe: no Node or server code. Used by the framework, the platform, every app's api and web.
- A module contract (in `apps/<app>/shared/<m>/<m>.contract.ts`) uses `defineSchema({ … })` with `field.*` rules only.
  Fixed lists are `export const <model><Field>Options = [...] as const` and are reused by the migration and the form.
- Pair rules: `field.text` ↔ `column.text`, `field.select(list)` ↔ `column.select(name, list)`, and so on.
