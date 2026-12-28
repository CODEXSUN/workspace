# Changelog

## Version State

Current version: 2.0.1

Release tag: v-2.0.1

Changelog label: v 2.0.1

Reference: #2.0.1

This changelog starts fresh for the CODEXSUN UI foundation. Earlier copied application history is not part of this workspace.

New entries keep database-facing work and application code work separate.

#### Database Changes

Records schema, migration, seed, tenant provisioning, and data compatibility changes.

#### App Codebase Changes

Records UI, API, service logic, tooling, packaging, and documentation changes.

## v-2.0.1

### [v 2.0.1] 2026-12-28 6:06 am - Align root release tooling

#### Database Changes

- Database update: No.

#### App Codebase Changes

- Bumped all repository packages to 2.0.1.
- Numbering starts again; before: 1.0.1.
- Version updates stay inside the owning repository and leave independent checkouts, worktrees and templates alone.
- Check root and nested app, Tauri and Cargo versions; update local Cargo lock entries and inherited workspace versions together.
- Preserve paths with spaces and renames, refuse private files, and stop safely on conflicting remote changes before any push.
- Resolve the LogicX3S folder through its existing app ID without renaming modules or changing rights (T464).

## v-1.0.1

### [v 1.0.1] 2026-12-22 - Align workspace package versions

#### Database Changes

- Database update: No (manual).

#### App Codebase Changes

- Aligned the shared UI and UIUX package versions at 1.0.1.

## v-1.0.0

### [v 1.0.0] 2026-12-22 12:00 pm - Establish workspace baseline

#### Database Changes

- Database update: No (manual).

#### App Codebase Changes

- Established the initial workspace package baseline.
