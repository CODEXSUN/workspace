import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { bumpNextVersion, bumpPatch, describeBump, findWorkspacePackageFiles } from "./version-bump.mjs";
import { checkVersions } from "./check-versions.mjs";

test("bump aligns inherited Cargo versions and local lock entries without changing registry crates", () => {
  const root = mkdtempSync(resolve(tmpdir(), "release-cargo-lock-"));
  const put = (file, body) => { mkdirSync(resolve(root, file, ".."), {recursive:true}); writeFileSync(resolve(root,file),body); };
  try {
    put("package.json", JSON.stringify({name:"fixture",version:"2.0.1"}));
    put("Cargo.toml", '[workspace.package]\nversion = "2.0.1"\n');
    put("desktop/Cargo.toml", '[package]\nname = "owned-desktop"\nversion.workspace = true\n');
    put("Cargo.lock", 'version = 4\n\n[[package]]\nname = "owned-desktop"\nversion = "2.0.1"\n\n[[package]]\nname = "owned-desktop"\nversion = "9.0.0"\nsource = "registry+https://example.invalid/index"\n');
    put("assist/documentation/CHANGELOG.md", '# Changelog\n\n## Version State\nCurrent version: 2.0.1\nRelease tag: v-2.0.1\nChangelog label: v 2.0.1\nReference: #2.0.1\n\n## v-2.0.1\n### [v 2.0.1] 2026-12-28 6:00 am - Initial fixture\n\n#### Database Changes\n- Database update: No.\n\n#### App Codebase Changes\n- Fictional fixture.\n');
    bumpNextVersion(root, "Aligned Rust versions", {databaseUpdate:false});
    assert.match(readFileSync(resolve(root,"Cargo.toml"),"utf8"),/version = "2\.0\.2"/u);
    assert.match(readFileSync(resolve(root,"Cargo.lock"),"utf8"),/name = "owned-desktop"\nversion = "2\.0\.2"/u);
    assert.match(readFileSync(resolve(root,"Cargo.lock"),"utf8"),/version = "9\.0\.0"\nsource = "registry/u);
    assert.deepEqual(checkVersions(root).failures,[]);
    put("Cargo.lock",readFileSync(resolve(root,"Cargo.lock"),"utf8").replace('version = "2.0.2"','version = "2.0.1"'));
    assert.match(checkVersions(root).failures.join("\n"), /local crate owned-desktop version is 2\.0\.1/u);
  } finally {rmSync(root,{recursive:true,force:true});}
});

test("bumps only a complete three-part numeric version", () => {
  assert.equal(bumpPatch("1.0.55"), "1.0.56");
  assert.equal(bumpPatch("1.0.99"), "1.1.1");
  assert.equal(bumpPatch("1.1.99"), "1.2.1");
  assert.equal(bumpPatch("2.0.99"), "2.1.1");
  assert.throws(() => bumpPatch("1.0.55beta"), /Unsupported version format/u);
  assert.throws(() => bumpPatch("1.0"), /Unsupported version format/u);
  assert.throws(() => bumpPatch("1.0.5.5"), /Unsupported version format/u);
});

test("workspace package list covers the root and matching packages", () => {
  const root = mkdtempSync(resolve(tmpdir(), "version-bump-"));
  try {
    for (const [dir, pkg] of [
      [".", { version: "1.0.0", workspaces: ["packages/*", "devkits/*", "devkits/*/web"] }],
      ["packages/ui", { version: "1.0.2" }],
      ["devkits/uiux", { version: "1.0.3" }],
      ["devkits/uiux/web", { version: "1.0.0" }],
    ]) {
      mkdirSync(resolve(root, dir), { recursive: true });
      writeFileSync(resolve(root, dir, "package.json"), JSON.stringify(pkg));
    }
    mkdirSync(resolve(root, "independent"), { recursive: true });
    writeFileSync(resolve(root, "independent", ".git"), "gitdir: external-checkout\n");
    writeFileSync(resolve(root, "independent", "package.json"), JSON.stringify({ name: "external", version: "8.8.8" }));
    mkdirSync(resolve(root, "worktree", "other"), { recursive: true });
    writeFileSync(resolve(root, "worktree", "other", "package.json"), JSON.stringify({ name: "other-worktree", version: "7.7.7" }));
    mkdirSync(resolve(root, "assist/documentation"), { recursive: true });
    writeFileSync(resolve(root, "assist/documentation/CHANGELOG.md"), "# Changelog\n\n## v-1.0.0\n\n### [v 1.0.0] 2026-12-27 9:05 pm - First\n");
    const files = findWorkspacePackageFiles(root).map((file) =>
      file.slice(root.length + 1).replaceAll("\\", "/"),
    );
    assert.deepEqual(files, [
      "devkits/uiux/package.json",
      "devkits/uiux/web/package.json",
      "package.json",
      "packages/ui/package.json",
    ]);
    const plan = describeBump(root);
    assert.equal(plan.nextVersion, "1.0.1");
    assert.equal(
      plan.packageFiles.find((file) => file.file === "devkits/uiux/package.json").currentVersion,
      "1.0.3",
    );
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("bump updates every package, nested app versions, lock ranges, and detects committed migrations", () => {
  const root = mkdtempSync(resolve(tmpdir(), "release-bump-"));
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
  try {
    const put = (file, text) => { mkdirSync(resolve(root, file, ".."), { recursive: true }); writeFileSync(resolve(root, file), text); };
    put("package.json", JSON.stringify({ name: "sample", version: "1.0.1" }, null, 2));
    put("shared/package.json", JSON.stringify({ name: "@codexsun/shared", version: "0.4.0" }, null, 2));
    put("apps/desktop/package.json", JSON.stringify({ name: "desktop", version: "0.3.0", dependencies: { "@codexsun/shared": "^0.4.0" } }, null, 2));
    put("apps/desktop/src-tauri/tauri.conf.json", JSON.stringify({ version: "0.3.0" }));
    put("apps/desktop/src-tauri/Cargo.toml", "[package]\nname = \"desktop\"\nversion = \"0.3.0\"\n\n[dependencies]\nversion = \"9.9.9\"\n");
    put("pnpm-lock.yaml", "lockfileVersion: '9.0'\n\nimporters:\n  .:\n    name: sample\n  ./apps/desktop:\n    dependencies:\n      '@codexsun/shared':\n        specifier: ^0.4.0\n        version: link:../../shared\npackages: {}\n");
    put("assist/documentation/CHANGELOG.md", "# Changelog\n\n## Version State\n\nCurrent version: 1.0.1\nRelease tag: v-1.0.1\nChangelog label: v 1.0.1\nReference: #1\n\n## v-1.0.1\n\n### [v 1.0.1] 2026-12-27 9:05 pm - Initial release\n\n#### Database Changes\n\n- Database update: No.\n\n#### App Codebase Changes\n\n- Initial release.\n");
    git("init", "-q", "-b", "main"); git("config", "user.name", "Release Test"); git("config", "user.email", "release-test@example.invalid");
    git("add", "."); git("commit", "-qm", "#1 - Initial release");
    put("apps/desktop/migrations/001-add-table.sql", "CREATE TABLE sample (id integer);\n");
    git("add", "."); git("commit", "-qm", "Add migration");
    const result = bumpNextVersion(root, "Add release summary");
    assert.equal(result.nextVersion, "1.0.2");
    assert.equal(result.reference, "2");
    assert.equal(result.databaseUpdate.hasUpdate, true);
    assert.equal(JSON.parse(readFileSync(resolve(root, "shared/package.json"), "utf8")).version, "1.0.2");
    assert.equal(JSON.parse(readFileSync(resolve(root, "apps/desktop/package.json"), "utf8")).dependencies["@codexsun/shared"], "^1.0.2");
    assert.equal(JSON.parse(readFileSync(resolve(root, "apps/desktop/src-tauri/tauri.conf.json"), "utf8")).version, "1.0.2");
    assert.match(readFileSync(resolve(root, "apps/desktop/src-tauri/Cargo.toml"), "utf8"), /^version = "1\.0\.2"$/mu);
    assert.match(readFileSync(resolve(root, "pnpm-lock.yaml"), "utf8"), /specifier: \^1\.0\.2/u);
    assert.match(readFileSync(resolve(root, "assist/documentation/CHANGELOG.md"), "utf8"), /Reference: #2[\s\S]*Database update: Yes\./u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("clean start writes the previous version and can only be used once", () => {
  const parent = mkdtempSync(resolve(tmpdir(), "release-start-"));
  const root = resolve(parent, "coditz");
  try {
    mkdirSync(resolve(root, "assist/documentation"), { recursive: true });
    writeFileSync(resolve(root, "package.json"), JSON.stringify({ name: "coditz", version: "1.52.2" }, null, 2));
    writeFileSync(resolve(root, "assist/documentation/CHANGELOG.md"), "# Changelog\n\n## v-1.52.2\n\n### [v 1.52.2] 2026-12-27 9:05 pm - Old release\n");
    const result = bumpNextVersion(root, "Clean start", { startVersion: "2.0.1" });
    assert.equal(result.nextVersion, "2.0.1");
    assert.equal(result.reference, "2.0.1");
    const log = readFileSync(resolve(root, "assist/documentation/CHANGELOG.md"), "utf8");
    assert.match(log, /Numbering starts again; before: 1\.52\.2\./u);
    assert.throws(() => bumpNextVersion(root, "Clean start again", { startVersion: "2.0.1" }), /only be used before/u);
  } finally { rmSync(parent, { recursive: true, force: true }); }
});
