# Changelog

## Version State

Current version: 1.0.4

## 1.0.4 (30 Dec 2026)

### Changes

- `cx check` verifies firm-scoped modules use generated firm migrations and flags direct repository/query bypasses.
- QC waits for a hydrated login or overview marker, preserves redacted auth/navigation diagnostics, and returns a failing exit code when a selected check fails.
- Core 1.0.5 QC11 visits all four configured pages on its held test copy.

## 1.0.3 (26 Dec 2026)

### Changes

- New apps mount UnsavedChangesGuard: Save on top and at the bottom left of every form, and a question before unsaved input is lost.
- `cx check` warns when an app does not mount it. The standard: mcp docs/04-standards/forms.md.

## 1.0.2 (25 Dec 2026)

### Changes

- Generated desks use the shared OverviewTop block with default empty counters.
- `cx check` warns when an app keeps a greeting function in its desk shell.

## 1.0.1

### Changes

- Generated lists ask once before a delete: the shared dialog of ListPage; the extra browser box is gone (from T131).
- Module stubs for D034: contract (shared/<m>/), module, service, migration with `column.*`, seed, test, typed web client.
- Select fields become const lists in the contract, reused by migration and form; `--routes`, `--repository`.
- Generated code is formatted by Biome before writing, so a Biome run no longer blocks `--force`.
- Initial deterministic app and page generators.

## 2026-12-23 — rollback + table prefix (D037)

- Migrations { up, down } with batches; migrate / status / rollback [--step N] / fresh / prefix commands.
- DB_PREFIX per app, added at runtime; history keeps plain names; db:prefix renames tables and indexes.
