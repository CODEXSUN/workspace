# T727 shared integration review

Sources: UI652775c and workspacea3c5dab. Ara retains sk360 app acceptance.

Two independent regressions reproduced and repaired:
- Root and direct index served new disk HTML with old snapshotted entry
  assets. Both routes now use the same startup snapshot and no-cache.
- A no-stylesheet page with its module in head ran the controller before
  the loader existed and left root hidden. A real JSDOM document test
  reproduced it; the controller now follows the loader in the body.

Checks:
- Framework full40:35passed, five existing opt-in DB skips, zero failures.
  Framework/contracts typechecks passed.
- Workspace tools:68initialpasses, one missing-dotenv setup failure.
  Added an own dependency junction; affected worktree-env12/12passed.
- UI full49files:203/204passed. The existing unchanged nested outer-tab
  focus test failed only in the broad run, as in the previous release.
  Isolated file6/6 and mandatory second group8files26/26passed.
  Full failure retained in UI reports/T727-full.log, not called green.
- UI typecheck/build/CSS/declarations/version passed, with the expected
  independent UI/workspace version warning.
- Digiter2.0.11 API/web typechecks and production build passed with the
  candidate shared code and non-secret Digiter Studio brand setting.
- Real built Digiter frontend served by candidate createApp on an
  ephemeral loopback port: login/refresh1440/375light/dark4/4passed,
  themes explicitly asserted, zero page errors/overflow. Auth was a
  signed-out401 fixture, not a real account or database-backed server.
  Browser/server closed. See digiter-browser.json and four screenshots.

Setup: own consumer links use matching React dependencies. Its UI copy
lives outside node_modules for native TS export loading. No foreign
source/dependency file edits. An unrelated lockfile pruning diff appeared
during review; preserved exact file/patch in unexpected-lock.* and restored
only this own worktree baseline. Pruning is excluded from the release.

Versions:UI1.0.48, workspace/framework/contracts/generator2.0.15.
No database, live service, relay or desktop change.
