import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { Env } from "../env.ts";
import { createApp } from "./app.ts";

test("createApp serves startup HTML and entry assets from its startup snapshot", async () => {
  const webDist = mkdtempSync(join(tmpdir(), "sk360-start-files-"));
  const assets = join(webDist, "assets");
  mkdirSync(assets);
  const indexPath = join(webDist, "index.html");
  const cssPath = join(assets, "index-abc.css");
  const jsPath = join(assets, "index-abc.js");
  writeFileSync(indexPath, '<link rel="stylesheet" href="/assets/index-abc.css"><script type="module" src="/assets/index-abc.js"></script>');
  writeFileSync(cssPath, "body{color:old}");
  writeFileSync(jsPath, "console.log('old entry')");
  const app = await createApp({ env: { LOG_LEVEL: "silent" } as Env, name: "sk360", version: "1.1.4", webDist });

  try {
    writeFileSync(indexPath, "new index");
    writeFileSync(cssPath, "body{color:new}");
    writeFileSync(jsPath, "console.log('new entry')");

    const page = await app.inject({ method: "GET", url: "/login" });
    assert.equal(page.statusCode, 200);
    assert.match(page.headers["cache-control"] ?? "", /no-cache/);
    assert.match(page.body, /index-abc\.css/);
    assert.doesNotMatch(page.body, /new index/);

    for (const url of ["/", "/index.html"]) {
      const direct = await app.inject({ method: "GET", url });
      assert.equal(direct.statusCode, 200);
      assert.match(direct.headers["cache-control"] ?? "", /no-cache/);
      assert.match(direct.body, /index-abc\.css/);
      assert.doesNotMatch(direct.body, /new index/);
    }

    const css = await app.inject({ method: "GET", url: "/assets/index-abc.css" });
    assert.equal(css.statusCode, 200);
    assert.equal(css.headers["cache-control"], "public, max-age=31536000, immutable");
    assert.equal(css.headers["content-type"], "text/css; charset=utf-8");
    assert.equal(css.body, "body{color:old}");

    const js = await app.inject({ method: "GET", url: "/assets/index-abc.js" });
    assert.equal(js.statusCode, 200);
    assert.equal(js.headers["cache-control"], "public, max-age=31536000, immutable");
    assert.equal(js.headers["content-type"], "text/javascript; charset=utf-8");
    assert.match(js.body, /old entry/);
  } finally {
    await app.close();
    rmSync(webDist, { recursive: true, force: true });
  }
});
