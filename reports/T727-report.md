# T727 report

## Changes

- Added a shared UI Vite plugin that moves built stylesheets after the bootstrap loader, holds the app root until styles are ready, and shows a plain HTML retry state after 20 seconds. Wired it into the sk360 app and the generated app template.
- Snapshotted the built index and referenced `/assets` files at server startup. The index uses `no-cache`; startup assets use immutable caching.
- Replaced the existing sk360 logo and favicon assets with bold square-viewBox SK marks. The application name remains `sk360`.
- Added first-paint, failure-retry, cache, and loader tests. Browser screenshots are in `artifacts/T727/`.

## Commit

- `b8b317e` — T727: show SK logo and start loader
- Shared UI and workspace/framework changes are committed in their nested repositories. Synced the task worktree with main. No push.

## Checks

- Point 1: test `first-paint.browser.mjs` passed with 12-second stylesheet delays at 1440×900 and 375×812 in light and dark themes; FCP was 64–100 ms. file `apps/sk360/web/tests/first-paint.browser.mjs`; picture `artifacts/T727/loader-1440-light.png`, `loader-375-dark.png`, `signin-1440-light.png`, `side-menu-375-dark.png`.
- Point 2: test `first-paint.browser.mjs` passed stylesheet and JavaScript failure, 20-second plain HTML error, and retry cases. file `apps/sk360/web/tests/first-paint.browser.mjs`; picture `artifacts/T727/failure-css-375.png`, `artifacts/T727/failure-js-375.png`.
- Point 3: test `createApp serves startup HTML and entry assets from its startup snapshot` passed, verifying startup snapshots and `no-cache`/immutable headers for HTML, CSS, and JS. file `packages/framework/src/http/app.test.ts`. No live service on port 5130 was used.
- Point 4: test `sk360 production build with shared start-page plugin` passed. The earlier transform was app-specific, so I added a shared plugin and wired both consumers. file `packages/ui/src/start-page.ts`.
- Point 5: test `first-paint.browser.mjs` checked the SK favicon asset and displayed logo. file `apps/sk360/web/src/public/logo/name.svg`; picture `artifacts/T727/tab-icon-375-dark.png`.
- Passed UI typecheck, targeted UI tests (3/3), and UI build; framework typecheck and startup asset test; sk360 check, typecheck, tests (3/3), and production build. Browser failure/slow-loading suite passed before final screenshot refresh; screenshot refresh and script syntax check also passed.
- Full server startup with a dedicated `_test` database was blocked because the configured MariaDB server requests unsupported `auth_gssapi_client` authentication. Browser tests used Vite preview on spare port 20317 with synthetic API data.

## Assumptions

- Kept the existing asset names and app name `sk360`; only the visible mark changed to SK.
- Used synthetic browser data and did not change login, users, mail, or database records.

## Open

- None for the code changes. A live database-backed startup check remains blocked by the MariaDB authentication plugin issue above.
