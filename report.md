Changes:
- Added the shared `OverviewTop` block, with local date and running time, time based greeting, app supplied subtitle, up to four nullable counters, status tones, responsive layout, and accessible counter actions.
- Updated the CX desk template to use `OverviewTop` and pass four empty counters. Added a CX warning for app local greeting functions.
- Added the UIUX gallery examples for one through four counters, all tones, null values, and long labels. Added desktop and mobile light/dark screenshots in `devkits/uiux/assist/reports/T253/`. All eight example and generated app checks had no horizontal overflow or console errors.
- Made and removed a temporary `overviewproof` app after CX check and app build. The Coditz Live route required sign in in a clean browser; no Live screenshot is included.
- Docs text for `mcp/docs/05-tools/new-app.md`: “DeskShell uses the shared OverviewTop block for the greeting, app supplied subtitle, local date/time and optional status counters. New apps start with four null counters; replace their values or actions with app data. Do not add a local greeting function to desk-shell.tsx.”
- Docs text for the UI pattern doc: “UI-505 OverviewTop is an app agnostic block. The app supplies the user's name, one subtitle line, and up to four nullable counters; it loads no data. Waiting is amber; Stuck is neutral at zero and red above zero; Working/Done are green. Desktop counters share one row, phone counters use two columns. Links/buttons keep accessible count+label names.”
- Per task instructions, the mcp docs themselves were not edited.

Commit:
- Root/CX: `0151474` Use shared OverviewTop in app template; `82a7490` sync main.
- UI: `ad33b29` Add shared OverviewTop block; `ccefff2` sync main.
- UIUX: `f8ef49b` Show OverviewTop in UI gallery.
- All changes are committed in `worktree/shared-overview`; no push or merge to main.

Checks:
- Passed UI typecheck and build after sync.
- Passed isolated UI tests: 30 files, 115 tests.
- Passed workspace typecheck and build; passed UIUX tests: 2 files, 2 tests.
- Passed CX `check overviewproof` with 0 warnings and generated app build before removing the temporary app.
- Passed `git diff --check` for all three repos and `pnpm wt sync`.
- One initial all-workspace parallel test run timed out in three rich-editor tests under load; the isolated full UI suite passed.

Assumptions:
- Date, clock, and greeting use the user's local browser time.
- `OverviewTop` itself does not fetch status data; the app owns counter values and actions.

Open:
- Copy the two supplied doc paragraphs into the named mcp docs when their owner updates those files.
- A Coditz Live screenshot remains unavailable because the clean browser showed its sign-in page.
