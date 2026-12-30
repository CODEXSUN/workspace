# T709 report

Changes: usage-aware deletion and suspend/restore behavior across framework, UI, and Core Location. Framework builds the inbound reference map, counts all users, and refuses unproven deletes. UI keeps the delete dialog open on `record-in-use` and offers Suspend. Core’s five Location modules use `when-unused`. Generator output points to Pattern-1’s user-to-source test rule.

Commit: `5cebf32` on `worktree/framework-t709-dg2`.
Other branch commits were verified on `worktree/ui-t709-dg2` and `worktree/core-t709-dg2`.

Checks:

Point 1: test `one reference map includes every declared line-table user and explicit delete policy` passed; file `packages/framework/src/module/define-module.test.ts`.
Point 2: test `when-unused deletes count every user and serialize against a new reference` passed (2 tests, 0 skipped) against a private MariaDB instance; file `packages/framework/src/module/references.integration.test.ts`. The test uses two pools and creates only randomly named `_test` databases.
Point 3: test `an unresolved declared reference makes delete-usage proof incomplete` passed; default delete integration test is present but skipped without DB environment; files `packages/framework/src/module/define-module.test.ts`, `packages/framework/src/module/references.integration.test.ts`.
Point 4: test `references validate targets, block used deletes and enforce a composite unique index` passed against the private MariaDB instance, covering inactive choices and current-value hydration; file `packages/framework/src/module/references.integration.test.ts`.
Point 5: test `keeps the delete dialog open and offers Suspend when the server reports references` passed; file `tests/entity-list-actions.test.tsx`; UI full suite passed (44 files, 179 tests; second suite 6 files, 18 tests), final focused suite passed (9 tests), typecheck passed; pictures `artifacts/t709-delete-in-use-1440.png` and `artifacts/t709-delete-in-use-375.png`.
Point 6: test `reserved id 1 is refused by update, delete and restore before any guard or write` passed; file `packages/framework/src/module/guard-locked.test.ts`.
Point 7: test `Core Location API allows user create/edit, reserves destructive actions, and protects every default` passed over HTTP on port 5221 against the private `core_wt_t709_roles_test` database; user/admin Suspend and Restore assertions ran; file `api/src/modules/common/location/location.roles.integration.test.ts`; Core unit suite passed (19 tests, 1 DB test skipped).
Point 8: test `all Core Location modules are available to users with add/edit, but not delete rights` passed; file `api/src/modules/common/location/location.rules.test.ts`; Core API and web typechecks passed against T709 worktree package links.
Contracts typecheck and 12 tests passed; framework typecheck and 33 tests passed with 5 integration tests skipped; generator suite passed (40 tests); common `pnpm test` passed with `packages/contracts/src/client.test.ts` registered. UI build passed with Tailwind at-rule warnings from the CSS minifier.

Pictures:

- 1440px: [t709-delete-in-use-1440.png](../artifacts/t709-delete-in-use-1440.png)
- 375px: [t709-delete-in-use-375.png](../artifacts/t709-delete-in-use-375.png)

Assumptions: Kept the Location badge as Inactive per the latest planner note; actions are Suspend and Restore. Existing `cx_activity` stores the before snapshot, actor, and time; no new table was added.

Open: The temporary isolated MariaDB data directory remains at `artifacts/t709-mariadb-data` because recursive cleanup was blocked by the command safety policy. Both foreground test servers were stopped. Remove that directory manually when convenient.
