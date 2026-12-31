# T727 report

## Changes

- Added a shared UI Vite plugin that moves built stylesheets after the bootstrap loader, holds the app root until styles are ready, and shows a plain HTML retry state after 20 seconds. Wired it into the sk360 app and the generated app template.
- Snapshotted the built index and referenced `/assets` files at server startup. The index uses `no-cache`; startup assets use immutable caching.
- Replaced the existing sk360 logo and favicon assets with bold square-viewBox SK marks. The application name remains `sk360`.
- Added first-paint, failure-retry, cache, and loader tests. Browser screenshots are in `artifacts/T727/`.

## Commit

- App: `b8b317e` — T727: show SK logo and start loader
- Shared UI: `2128346` — T727: add shared start page loader
- Workspace/framework: `505783c` — T727: cache startup assets and wire shared loader
- Synced the task worktree with main after these commits. No push.

## Checks

- Point 1: Browser checks passed at 1440×900 and 375×812 in light and dark themes with 12-second stylesheet delays. First contentful paint measured 64–100 ms; screenshots: `artifacts/T727/loader-*`, `signin-*`, and `side-menu-*`.
- Point 2: Browser checks passed for stylesheet and JavaScript failures, the 20-second plain HTML error, and retry. Evidence: `artifacts/T727/failure-css-375.png` and `failure-js-375.png`.
- Point 3: `packages/framework/src/http/app.test.ts` passed; it verifies startup snapshots and `no-cache`/immutable headers for HTML, CSS, and JS. No live service on port 5130 was used.
- Point 4: The prior transform existed only in app-specific configs, not a shared package. Added `packages/ui/src/start-page.ts` and wired the shared plugin in both the sk360 app and generated app template.
- Point 5: The five existing logo assets now use bold SK marks and a square `0 0 128 128` viewBox, used for light, dark, sign-in, side menu, loader, and browser tab. Evidence: `artifacts/T727/tab-icon-*` plus login, loader, and menu screenshots.
- Passed UI typecheck, targeted UI tests (3/3), and UI build; framework typecheck and startup asset test; sk360 check, typecheck, tests (3/3), and production build. Browser failure/slow-loading suite passed before final screenshot refresh; screenshot refresh and script syntax check also passed.
- Full server startup with a dedicated `_test` database was blocked because the configured MariaDB server requests unsupported `auth_gssapi_client` authentication. Browser tests used Vite preview on spare port 20317 with synthetic API data.

## Assumptions

- Kept the existing asset names and app name `sk360`; only the visible mark changed to SK.
- Used synthetic browser data and did not change login, users, mail, or database records.

## Open

- None for the code changes. A live database-backed startup check remains blocked by the MariaDB authentication plugin issue above.
