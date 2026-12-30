# T653 report

## Changes

- Added production managed Core reference data from the approved legacy India seed files for country, state, district, city, and pincode. The legacy samples remain unchanged in meaning and are loaded after the default row.
- Added ancestry trails to the shared reference lookup. Parent choices now show the selected item followed by each parent, such as `City / District / State / Country`; an empty search returns an empty list instead of issuing an empty SQL `IN` query.
- Updated the generated module metadata and checker to recognize production reference data. Parent reference labels in generated forms and lists use the target module's singular label.
- Fixed reserved default protection for API records whose public representation omits the internal numeric id. The five default rows remain protected by direct API requests.
- Made the default shield a native keyboard reachable button. Added accessible names to mobile filter and sort controls.

## Commit

- Task branch commit: `b964356` — Support reference datasets and ancestry lookup labels.
- Core and shared UI nested repositories have their separate task-branch commits in their own worktrees.

## Checks

- Point 1: file `apps/core/api/src/modules/common/location/country/country.module.ts`; all five modules are under `common/location/{country,state,district,city,pincode}`. The approved source rows are 6 countries, 37 states, 38 districts, 22 cities, and 27 pincodes. The database has those counts plus id-1 default in each list: 7, 38, 39, 23, and 28.
- Point 2: file `apps/core/shared/common/location/country/country.contract.ts`; common fields continue to come from the shared framework record contract.
- Point 3: file `apps/core/cx.app.json`; it records the requested fields and references for all five modules.
- Point 4: test authenticated API duplicate-scope and in-use-delete checks passed; duplicate values are refused in their scope and accepted across distinct parents.
- Point 5: test `packages/framework/src/module/guard-locked.test.ts` passed 3/3; direct API requests refused edit/inactive/delete/restore against id 1 for all five modules (20 refusals).
- Point 6: file `packages/ui/src/blocks/data/entity-list/entity-list.tsx`; the default shield is an accessible button. Picture `worktree/_keep/core-location-country-1440.png`.
- Point 7: test real-browser CRUD across all five pages passed: add, edit, inactive status, delete, refused parent-in-use delete, first-input focus, default row, and F5. Pictures `worktree/_keep/core-location-country-375.png`, `worktree/_keep/core-location-state-1440.png`, `worktree/_keep/core-location-state-375.png`, `worktree/_keep/core-location-district-1440.png`, `worktree/_keep/core-location-district-375.png`, `worktree/_keep/core-location-city-1440.png`, `worktree/_keep/core-location-city-375.png`, `worktree/_keep/core-location-pincode-1440.png`, and `worktree/_keep/core-location-pincode-375.png`.
- Point 8: file `apps/core/README.md`; it documents list, UUID read, and lookup routes. No other app was wired to Core.
- Rework data and migration checks: test `apps/core/api/src/modules/common/location/location.reference.test.ts` passed source counts and parent UUID checks. Used worktree generated local DB settings in an ignored Core `.env` for `core_t653_test`; no env values were printed. `pnpm db migrate`, `pnpm db rollback --step 25` (all 25 reversible schema and seed migrations), `pnpm db migrate`, and `pnpm db reference` passed; a second reference load reported nothing to do. The foundational user migration and managed reference-data versions have no down step, so a higher `--step 30` request was refused without changing them.
- Rework ancestry check: test direct lookup returned `T653 X City / T653 X District / T653 X State / T653 X Country A`; a no-match search returned an empty array.
- Rework point 4: reference lookup now checks `view` permission and firm scope independently for the direct target and every ancestor. Synthetic tests prove an allowed direct target is still denied when an ancestor's view permission fails, and that mixed global/firm-scoped ancestry filters each scoped table to the active firm without returning a forbidden parent label. Generator test confirms emitted ancestry metadata carries each parent target.
- Final demo handoff: test the running built app at `http://127.0.0.1:5091` returned HTTP 204 from the auth probe. The ignored test login source is `apps/core/.env` (`ADMIN_EMAIL` and `ADMIN_PASSWORD` keys only; no credentials are included here). Queried all five modules for T653-prefixed fields in the dedicated test DB; none remained, and no other rows were changed.
- Final pictures: refreshed all 10 clean-state browser screenshots and copied them to `C:/workspace/worktree/_keep/core-location-{country,state,district,city,pincode}-{1440,375}.png`.
- Rework cross-app checks: test modified `cx` checker passed against existing Texlabs (27 modules, 0 problems, 0 warnings) and Digiter (16 modules, 0 problems, 0 warnings). Core `cx check`: 5 modules, 0 problems, 0 warnings.
- Core typecheck, build, and tests passed (16/16). Framework typecheck and reserved guard tests passed (3/3). Shared UI typecheck, build, and entity-list action tests passed (7/7).
- Rework point 4 checks: framework typecheck passed; framework suite passed 29 tests (4 DB-dependent skips), including both synthetic visibility tests. CX typecheck and suite passed 32/32, including generated ancestry target metadata. Core typecheck and production build passed; Vite emitted the existing large chunk advisory.
- Common root runner: registered `reference-visibility.test.ts` explicitly in `pnpm test`; the full root command passed, including 68 root tests, workspace framework/CX/platform/UI suites and Core tests (Core 16/16; UI 44/44 plus focused UI 18/18). Framework ran 29 passing tests with 4 DB-dependent skips. Existing non-failing UI `scrollBy()` jsdom notices appeared.
- Targeted Biome lint on the Core location pages and shared entity list exited successfully. The repository Biome config prints its existing deprecation notice; generated location forms also report existing style/unused-state warnings.

## Assumptions

- The legacy seed files are the approved source of truth, including their original coverage and mapping choices; I did not silently fill missing entries or revise their values.
- The default row is provided by each migration and the production managed reference loader adds only the approved non-default records.
- No other app was wired to Core as part of this task.

## Open

- No app integration or public Core address was added, as specified in the task.

## Rework — 30 Dec

### Changes

1. All five Location lists sort the reserved `default1` row first, then by `sort_order`, then by name. Test: `Core Location lists put the default first, then sort order and name`.
2. Users see Common → Location in `/app` and can create and edit all five lists. Admin and super-admin menus retain the same Location group. User forms hide the Active switch; payloads preserve an existing status.
3. Server service guards permit only admin and super-admin roles to deactivate or delete Location rows. The framework reserved-row guard continues to refuse updates and deletes for id 1 for every role.
4. Role changes are limited to Core Location. User defaults remain view/create/update; no other app or module permissions were changed.

### Commit

- Task worktree: `27a8174` — Generate common Location routes in both desks.
- Core nested repository: committed as “Open Core Location to users with safe edits” on the same task branch.
- Earlier ancestry permission fix is committed in the task worktree and Core nested repository.

### Checks

- Core API integration on `http://127.0.0.1:5091`, isolated `core_t653_test`: 20/20 passed. It signs in as user/admin/super-admin, creates and edits a made-up row in each module as user, confirms user deactivate/delete are refused, confirms admin deactivation, and confirms every role cannot edit/deactivate/delete each default row. Test-created rows are deleted in cleanup.
- Core typecheck and build passed. `pnpm cx check core`: 5 modules, 0 problems, 0 warnings. CX typecheck and tests passed (33/33).
- Full `pnpm test` passed: 68 root tests; framework 29 passed with 4 database-dependent skips; UI 44/44 and focused UI 18/18; Core 19 passed with the opt-in API test skipped in that aggregate run. The separate Core integration run above executed all 20 tests.
- Browser check signed in as a normal user: Common → Location visible, all five routes load, New Country is available, and the Active switch is hidden on the user form. Default row appears first. Screenshots: `C:/workspace/worktree/_keep/core-location-user-1440.png` and `C:/workspace/worktree/_keep/core-location-user-375.png`.
- Targeted Biome check completed with no errors; it reported existing style/unused-state notices in the generated location forms. Core build emitted the existing large-chunk advisory.

### Assumptions

- Admin and super-admin are the Location manager roles; the signed-in `user` role keeps the requested add/edit permissions.
- The isolated Core test database and local server on port 5091 are the only runtime target for this rework.

### Open

- No Core or shared code was merged to main.

## Final follow-up — 30 Dec

### Changes

- New State, District, City, and Pincode forms include the reserved parent option at the top and select it by default. Country id 1 displays India; the other defaults display `-`. New forms focus the first data field so the selected parent is shown by its label.
- Enter advances through Code, Name, and Sort Order to Save. Enter submits only when Save is focused.
- Removed the requested Country row with code `ZZ` and name `TEST Land`; preserved `asfsdf`.

### Commit

- Core nested repository: Finalize Core Location defaults and keyboard flow.
- Task worktree report commit: recorded after commit.

### Checks

- Core typecheck and production build passed after the final form changes. `pnpm cx check core`: 5 modules, 0 problems, 0 warnings.
- Core Location API integration: 20/20 passed against `core_t653_test` on port 5091.
- Browser smoke confirmed India and `-` are selected and first in each parent picker. Keyboard smoke confirmed Enter moves Code → Name → Sort Order → Save; only Enter on Save created the test State, which was then deleted. No browser page errors.
- Confirmed the requested `ZZ` / `TEST Land` row was deleted and `asfsdf` remains. Core is running on port 5091.
- Updated screenshots: [desktop State default picker](../_keep/core-v2-state-default-1440.png) and [phone State default picker](../_keep/core-v2-state-default-375.png).

### Assumptions

- “ZZ TEST Land” referred to the row with code `ZZ` and name `TEST Land`.
- Runtime changes were limited to the isolated Core test database `core_t653_test`.

### Open

- None.

## Final lookup follow-up — 30 Dec

### Changes

- Shared UpsertForm fields can now request all lookup options on focus. State, District, City, and Pincode parent lookups use it; the selected default stays first and marked, and typing filters the full list.
- The prior T653 shield accessibility changes in EntityList are included in the shared UI commit.

### Commit

- Task worktree commit: `9e74126` — Report T653 Location final review fixes.
- Shared UI nested repository: Expose full option lists in form lookups.
- Core nested repository: Show all Core location parent choices on open.

### Checks

- Shared UI typecheck and build passed. Core typecheck and production build passed. `pnpm cx check core`: 5 modules, 0 problems, 0 warnings.
- Core Location API integration: 20/20 passed after starting Core on port 5091.
- Browser check across all four parent lookups: Country opened with 7 choices, State 38, District 39, City 23. India / `-` was first and `aria-selected=true` in each. Typing `United States` filtered Country to that one row. ArrowDown opened all 7 Country rows.
- Screenshots: [desktop full picker](../_keep/core-v2-state-default-1440.png) and [phone full picker](../_keep/core-v2-state-default-375.png).
- IMerge: no merge command is available to the co3 worker; commits remain on the T653 worktree branch for lead/ara review.

### Assumptions

- “IMerge result” means the task branch should be reported for lead/ara integration review; co3 should not merge it to main.

### Open

- Awaiting lead/ara review and merge.

## T690 — Location: yellow only in the shield icon (rework)

### Changes

- Kept the reserved default Location row neutral and applied pale yellow fill with a dark stroke only to its shield icon.
- Removed Sort Order from all five Location forms and lists. The API and database field remain intact; create still receives the next server-generated number, while edit payloads omit the field to preserve its current value.
- Set list columns to Name, Code where available, reference by name, Status, and Action (Pincode: Pincode, Area, City, Status, Action). Shared list behavior continues to provide the serial number and action column.
- Set form fields to Name, Code where available, reference, and Active last (Pincode: Pincode, Area, City, Active). Legacy `sort=sort_order` links are ignored safely; normal Name and Code sorting still use visible columns.
- Added an integration assertion that editing a Location record without Sort Order preserves the server-assigned value. Kept Core/shared package version at 1.0.6 and updated release #6; no schema migration was added.

### Commit

- Core app: `24ac4b8` — T690: Hide Location sort order from UI.
- Original shield styling remains in Core app commit `2670937`.

### Checks

- Core typecheck and production build passed. Version check passed for 1.0.6.
- Shared UI build passed on main `0eea75f`; only existing Lightning CSS at-rule warnings were emitted. Core build passed on the same UI version.
- Focused shared UI tests passed: `upsert-form-navigation` and `entity-list-paging`, 13 tests total. This covers Enter navigation to Save and controlled hidden-column state.
- Existing targeted Playwright shield proof passed at desktop and phone sizes, in light and dark themes; screenshots are in `../_keep/core-shield-icon-*.png`.
- The Core Location API integration test was updated but not run because the only configured app port (5091) was already occupied; no app or database was touched.

### Assumptions

- The shared shield button's accessible name `Default, no actions` is the stable semantic selector for the reserved default row.
- District and City have no Code field in the Core data contract, so their lists/forms omit Code.

### Open

- T691 changes are still uncommitted in their separate UI worktree and are not on UI main. The required Core build with merged T691 button-hover changes remains pending that merge. No live app or database was changed.

## Shared generator rework — 30 Dec

### Changes

- `cx make migration` now writes grouped migrations under the configured module group, matching the generated registry import.
- `cx make module --reference-data` creates an empty typed `<module>.reference.ts` and imports/registers it. It adds no unapproved rows and leaves an existing reference file untouched during regeneration.
- Grouped parent modules now import child contracts through the child group alias and child modules through a relative path that resolves to the grouped child file.
- `cx check` now checks that a declared reference set is imported and registered.

### Commit

- Generator code commit: `9cc59bb7cc499169016a06c9c8e4a706ec06182b` — Fix grouped cx module generation.

### Checks

- Focused generator and framework ancestry tests: 27/27 passed. This includes grouped migration placement and registry target, generated reference wiring and preservation, grouped parent/child import targets, each ancestor view check, and mixed per-table firm scope.
- `pnpm --filter @codexsun/cx typecheck` passed; `pnpm cx check core` passed with 5 modules, 0 problems, 0 warnings.
- Targeted Biome check reports existing diagnostics in the checked files (`useTemplate`, `noNonNullAssertion`, and `noUnusedVariables`); no formatter fixes were applied. `devkits/cx` has test and typecheck scripts but no build script.
- Root, UI, and Core refs each merge cleanly with their respective `main` refs using `git merge-tree --write-tree`. Generator root ref: `9cc59bb7cc499169016a06c9c8e4a706ec06182b`; UI ref: `b40ab1c903778e1b70e3c84a920af018c6f88ad4`; Core ref: `2cb312c6a8d3d0a4766866ae444393950244ab5c`.
- Existing Core demo on port 5091 returned HTTP 200.

### Assumptions

- A newly declared reference set starts empty until approved rows are added; previously authored reference data remains owned by its file and is not regenerated.

### Open

- Ready for ara’s shared-first release integration review.

## Lookup text rework — 30 Dec

### Changes

- Shared lookup fields can select their current value when focused. Typing replaces the existing label; leaving without choosing restores the previous selection.
- Enabled this behavior on the Country, State, District, and City parent pickers used by the four New forms.
- Added focused shared-lookup tests for mouse click and keyboard focus.

### Commit

- Task worktree commit: `63d0376` — Record final T653 picker verification.
- Shared UI nested repository: Replace selected lookup values on focus.
- Core nested repository: Enable replaceable parent lookup text.

### Checks

- Real browser, click and keyboard focus, across all four pickers: Country `united s` → United States; State `tamil` → Tamil Nadu; District `nil` → The Nilgiris; City `avin` → Avinashi. Each typed value replaced the old label; blur without choosing restored India or `-`. No page errors.
- Focused shared lookup tests passed: 2/2.
- Shared UI typecheck/build and Core typecheck/build passed. Core running at `http://127.0.0.1:5091`.
- Screenshots: [desktop replacement and match](../_keep/core-v3-lookup-replace-1440.png) and [phone replacement and match](../_keep/core-v3-lookup-replace-375.png).
- IMerge: no merge performed; T653 commits remain on the task branch for lead/ara review.

### Assumptions

- If the user leaves the parent lookup without selecting a matching row, the choice that was present on focus should remain saved.

### Open

- Awaiting lead/ara review and merge.
