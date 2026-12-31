# Changelog

## Version State

Current version: 2.0.17

Release tag: v-2.0.17

Changelog label: v 2.0.17

Reference: #2.0.17

This changelog starts fresh for the CODEXSUN UI foundation. Earlier copied application history is not part of this workspace.

New entries keep database-facing work and application code work separate.

#### Database Changes

Records schema, migration, seed, tenant provisioning, and data compatibility changes.

#### App Codebase Changes

Records UI, API, service logic, tooling, packaging, and documentation changes.

## v-2.0.17

### [v 2.0.17] 2026-12-31 5:35 pm - Secure role sessions across tabs

#### Database Changes

- Database update: No.

#### App Codebase Changes

- Bumped all repository packages to 2.0.17.
- Generated apps route sign-ins only to the signed-in role's own desk or the existing authenticated print route.
- Cross-tab sign-out and account changes clear stale client data before opening the new role desk; unsaved forms can stop a sign-out before the server session is ended.
- Added tests for fresh private session cookies and exact hashed-session logout revocation; no auth rights, cookie settings or session lifetime changed.
- Release checks now prefer the fetched remote release baseline when the local main branch is stale.

## v-2.0.16

### [v 2.0.16] 2026-12-31 4:45 pm - Date and time field

#### Database Changes

- Database update: No.

#### App Codebase Changes

- Contracts have field.dateTime (exact UTC date and time); the framework has column.timestamp for new tables and columns.

## v-2.0.15

### [v 2.0.15] 2026-12-31 10:59 am - Reliable startup snapshots and generated loading pages

#### Database Changes

- Database update: No.

#### App Codebase Changes

- Bumped all repository packages to 2.0.15.
- Serve startup HTML and its entry assets from the same snapshot, including root, direct index and SPA page requests.
- Generated apps use the shared first-paint loader plugin and timed retry state.
- Verified a second consumer: Digiter API/web typechecks, production build and four desktop/mobile/theme login and refresh checks passed.

## v-2.0.14

### [v 2.0.14] 2026-12-31 8:04 am - Location server paging and generated menu icons

#### Database Changes

- Database update: No.

#### App Codebase Changes

- Bumped all repository packages to 2.0.14.
- Apply Location column filters and numeric sorting on the server, with consistent reserved-default ordering and stable paging ties (T714).
- Generate unique Location and other page icons instead of reusing the same menu icon.

## v-2.0.13

### [v 2.0.13] 2026-12-30 10:56 pm - Reusable browser quality checks

#### Database Changes

- Database update: No.

#### App Codebase Changes

- Bumped all repository packages to 2.0.13.
- Added reusable browser QC checks and app profiles, with loopback/test-database guards, redacted diagnostics, pictures and machine-readable results (T684).
- Corrected readiness timeouts and return a failing exit code when selected checks fail.
- Retained the shared changelog integration check alongside QC in the workspace test runner.

## v-2.0.12

### [v 2.0.12] 2026-12-30 4:13 pm - Lock Digiter and sk360 router dependencies

#### Database Changes

- Database update: No.

#### App Codebase Changes

- Bumped all repository packages to 2.0.12.
- Locked the Digiter and sk360 router and browser test dependencies (T634).

## v-2.0.11

### [v 2.0.11] 2026-12-30 2:10 pm - Lock Texlabs router dependencies

#### Database Changes

- Database update: No.

#### App Codebase Changes

- Bumped all repository packages to 2.0.11.
- Locked the Texlabs router and browser test dependencies (T634).

## v-2.0.10

### [v 2.0.10] 2026-12-30 1:27 pm - Lock Core workspace dependencies

#### Database Changes

- Database update: No.

#### App Codebase Changes

- Bumped all repository packages to 2.0.10.
- Added Core and Core Shared lockfile importers for reproducible installs (T634).

## v-2.0.9

### [v 2.0.9] 2026-12-30 12:28 pm - Keep desk addresses and list state in the URL

#### Database Changes

- Database update: No.

#### App Codebase Changes

- Bumped all repository packages to 2.0.9.
- Generated apps use router-backed desk and list addresses. Admin sign-in replaces the login address with the admin desk, and valid deep links survive refresh (T635).

## v-2.0.8

### [v 2.0.8] 2026-12-30 11:25 am - Generate grouped modules and protect reference lookups

#### Database Changes

- Database update: Yes.
- Migration: Shared table creation support for Core Location. App migrations are in Core.
- Existing data: The shared release does not run a migration or change stored rows.

#### App Codebase Changes

- Bumped all repository packages to 2.0.8.
- Grouped modules generate migrations and child imports in the configured path. Reference data is wired without overwriting existing files. Lookup ancestry respects each table scope and view right. (T653).

## v-2.0.7

### [v 2.0.7] 2026-12-30 7:22 am - Checked releases and safer worktree setup

#### Database Changes

- Database update: No.

#### App Codebase Changes

- Bumped all repository packages to 2.0.7.
- Added `pnpm ready` to check the current task report and `pnpm accept` to prepare a versioned release, scan outgoing commits, and confirm a normal push (T580).
- Worktree setup reuses repository metadata and preserves supported local database values (T582).
- Worktree cleanup previews leave folders in place, and size reports identify partial scans (T582).

## v-2.0.6

### [v 2.0.6] 2026-12-29 5:17 pm - Audit initial app schemas without a prior release marker

#### Database Changes

- Database update: No.

#### App Codebase Changes

- Bumped all repository packages to 2.0.6.
- Audit an app's first release from its initial committed tree when no accepted release marker exists (T637).
- Include initial migrations and module registries in automatic database-change detection; later releases check only their own intervals.
- Keep undeclared schema changes, malformed changelogs and divergent accepted history blocked. An unmarked later main version is not silently trusted as a release boundary.

## v-2.0.5

### [v 2.0.5] 2026-12-29 10:25 am - Lock LogicX3S workspace routing dependencies

#### Database Changes

- Database update: No.

#### App Codebase Changes

- Bumped all repository packages to 2.0.5.
- Register the existing LogicX3S workspace importer and pin its React Query and React Router dependencies to the checked resolved versions (T549).
- Keep unrelated local lockfile edits outside the release; no application data or schema changes.

## v-2.0.4

### [v 2.0.4] 2026-12-28 4:22 pm - Release checker task and registry evidence

#### Database Changes

- Database update: No.

#### App Codebase Changes

- Bumped all repository packages to 2.0.4.
- Release history distinguishes hash-prefixed task commits from release candidates using package-version and changelog evidence. Database changes in task commits remain part of the next release interval.
- Valid `cx.app.json` files without an `entities` field use an empty module registry for database-change checks; malformed configs and explicit invalid registries still fail closed.

## v-2.0.3

### [v 2.0.3] 2026-12-28 2:07 pm - Database release audit across releases

#### Database Changes

- Database update: No.

#### App Codebase Changes

- Bumped all repository packages to 2.0.3.
- Database version checks audit each release since accepted main and pending changes, so a later release cannot hide an earlier migration change marked as No.
- Fully documented retirement of the local API can pass only when the target has no active server, migration/module registry, or registered modules; active migration, schema, and registry changes remain detected.
- Missing or divergent accepted release history now fails closed.

## v-2.0.2

### [v 2.0.2] 2026-12-28 11:25 am - Hide unsupported password reset links in generated apps

#### Database Changes

- Database update: No.

#### App Codebase Changes

- Bumped all repository packages to 2.0.2.
- Generated apps omit an unsupported password-reset URL, so shared LoginPage hides the dead Forgot password link (T505).
- Keep existing sign-in behavior and shared opt-in recovery settings; no reset function, account change or database update is added.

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
