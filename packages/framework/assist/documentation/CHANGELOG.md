# Changelog

## Unreleased

- Added per-module delete policies, inbound reference usage counts, safe hard deletion with history snapshots, and explicit suspend actions.

## 1.1.0

- Modules can belong to a firm (`firmScoped`): every read, write, lookup, history and private file stays inside the firm of the session.
- `exportEnabled` adds the CSV export. Modules without firms keep their export right as before.

## 1.0.4

- Public copies of approved private photos: createPublicPhotoCopy, openPublicPhotoCopy, deletePublicPhotoCopy. New random id, WebP without camera data, the original stays private.

## 1.0.3

- Automatic codes: peekCode shows the next free number without taking it
- keepShownCode saves the shown number, or refuses it when another record has it

## 1.0.2

- `Service.guardLocked(action, current, actor, db, values)`: a module can refuse an update, delete or restore after the record is locked and before anything is written (owner, already sent, approved).

## Unreleased

- Added opt-in firm-scoped module repository, history, reference lookup, and private file access.
- Fix: rolling back to an older version failed (MariaDB 1906) on modules with a unique field, because the generated `<field>_live` column was written back. Generated columns are now never written and never sent to the browser or into new history lines.
- Added nested line modules, ordered parent links, atomic parent saves, parent history snapshots and content-version checks.

## 1.0.1

- D034 structure: contracts/, database/, http/, module/, behaviours/, security/ (passwords moved here from platform).
- Common columns on every table (id, 8-char uuid, is_active, created_by, updated_by, timestamps, deleted_at); `column.*` helpers; `createTable` and `extendTable` take the same column list.
- `defineModule()`, `Repository`, `Service` (hooks, history in the same transaction, restore), `hashesPassword` behaviour, custom `routes` and `repository` options.
- Clean rebuild from the old framework: env, database, migrations, errors, app with OpenAPI and one-port web.

## 2026-12-23 — rollback + table prefix (D037)

- Migrations { up, down } with batches; migrate / status / rollback [--step N] / fresh / prefix commands.
- DB_PREFIX per app, added at runtime; history keeps plain names; db:prefix renames tables and indexes.
