import assert from "node:assert/strict";
import test from "node:test";
import { formatChangelogCommitSubject, parseLatestVersionedChangelogEntry, releaseReference } from "./changelog.mjs";
import { checkVersions } from "./check-versions.mjs";

test("release references follow the full version through the 1.0 boundary", () => {
  assert.equal(releaseReference("1.0.99"), "99");
  assert.equal(releaseReference("1.1.1"), "1.1");
  assert.equal(releaseReference("1.1.99"), "1.99");
  assert.equal(releaseReference("1.2.1"), "2.1");
  assert.equal(releaseReference("2.0.1"), "2.0.1");
  assert.throws(() => releaseReference("1.0.100"), /patch must be from 1 to 99/u);
});

test("changelog parser keeps dotted release references in commit subjects", () => {
  const entry = parseLatestVersionedChangelogEntry([
    "# Changelog", "", "## Version State", "Current version: 2.0.3", "Reference: #2.0.3", "",
    "## v-2.0.3", "### [v 2.0.3] 2026-12-27 9:05 pm - Release current format",
  ].join("\n"));
  assert.equal(entry.reference, "2.0.3");
  assert.equal(formatChangelogCommitSubject(entry), "#2.0.3 - Release current format");
});

test("release parser rejects a reference that does not match the version", () => {
  assert.throws(() => parseLatestVersionedChangelogEntry([
    "## Version State", "Reference: #2.0.2", "", "## v-2.0.3", "### [v 2.0.3] 2026-12-27 9:05 pm - Bad reference",
  ].join("\n")), /reference or title is invalid/u);
});

test("new apps use the shared #1 first release format", async () => {
  const { readFile } = await import("node:fs/promises");
  const template = await readFile(new URL("../devkits/cx/templates/app/assist/documentation/CHANGELOG.md", import.meta.url), "utf8");
  const generator = await readFile(new URL("../devkits/cx/src/make-app.ts", import.meta.url), "utf8");
  assert.match(template, /Current version: \{\{VERSION\}\}[\s\S]*Reference: #1/u);
  assert.match(generator, /First commit subject: #1 - Initialize \$\{values\.APP_NAME\}/u);
});

test("version checker accepts an aligned temporary repository", async () => {
  const { mkdtemp, mkdir, rm, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const repo = await mkdtemp(join(tmpdir(), "release-check-"));
  try {
    await mkdir(join(repo, "assist", "documentation"), { recursive: true });
    await writeFile(join(repo, "package.json"), JSON.stringify({ name: "sample", version: "2.0.3" }));
    await writeFile(join(repo, "assist", "documentation", "CHANGELOG.md"), [
      "# Changelog", "", "## Version State", "Current version: 2.0.3", "Release tag: v-2.0.3", "Changelog label: v 2.0.3", "Reference: #2.0.3", "",
      "## v-2.0.3", "### [v 2.0.3] 2026-12-27 9:05 pm - Current release", "", "#### Database Changes", "", "- Database update: No.", "", "#### App Codebase Changes", "", "- Current release format.", "",
    ].join("\n"));
    assert.deepEqual(checkVersions(repo).failures, []);
    assert.deepEqual(checkVersions(repo, "#2.0.3 - Current release").failures, []);
    assert.match(checkVersions(repo, "#3 - Current release").failures.join("\n"), /Commit subject/u);
  } finally { await rm(repo, { recursive: true, force: true }); }
});

test("version checker validates root and nested app manifests but excludes external repositories and worktrees", async () => {
  const { mkdtemp, mkdir, rm, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const repo = await mkdtemp(join(tmpdir(), "release-manifest-check-"));
  try {
    await mkdir(join(repo, "assist", "documentation"), { recursive: true });
    await writeFile(join(repo, "package.json"), JSON.stringify({ name: "sample", version: "1.0.1" }));
    await writeFile(join(repo, "cx.app.json"), JSON.stringify({ version: "9.9.9" }));
    await writeFile(join(repo, "tauri.conf.json"), JSON.stringify({ version: "9.9.9" }));
    await mkdir(join(repo, "desktop", "src-tauri"), { recursive: true });
    await writeFile(join(repo, "desktop", "src-tauri", "Cargo.toml"), "[package]\nname = \"desktop\"\nversion = \"9.9.9\"\n\n[dependencies]\nversion = \"8.8.8\"\n");
    await mkdir(join(repo, "external"), { recursive: true });
    await writeFile(join(repo, "external", ".git"), "gitdir: outside\n");
    await writeFile(join(repo, "external", "package.json"), JSON.stringify({ name: "external", version: "8.8.8" }));
    await writeFile(join(repo, "external", "cx.app.json"), JSON.stringify({ version: "8.8.8" }));
    await mkdir(join(repo, "worktree", "linked"), { recursive: true });
    await writeFile(join(repo, "worktree", "linked", "package.json"), JSON.stringify({ name: "linked", version: "7.7.7" }));
    await writeFile(join(repo, "assist", "documentation", "CHANGELOG.md"), [
      "# Changelog", "", "## Version State", "Current version: 1.0.1", "Release tag: v-1.0.1", "Changelog label: v 1.0.1", "Reference: #1", "",
      "## v-1.0.1", "### [v 1.0.1] 2026-12-27 9:05 pm - Current release", "", "#### Database Changes", "", "- Database update: No.", "", "#### App Codebase Changes", "", "- Current release format.", "",
    ].join("\n"));
    const failures = checkVersions(repo).failures.join("\n");
    assert.match(failures, /cx\.app\.json version is 9\.9\.9/u);
    assert.match(failures, /tauri\.conf\.json version is 9\.9\.9/u);
    assert.match(failures, /desktop[\\/]src-tauri[\\/]Cargo\.toml version is 9\.9\.9/u);
    assert.doesNotMatch(failures, /external|linked/u);
    await writeFile(join(repo, "cx.app.json"), JSON.stringify({ version: "1.0.1" }));
    await writeFile(join(repo, "tauri.conf.json"), JSON.stringify({ version: "1.0.1" }));
    await writeFile(join(repo, "desktop", "src-tauri", "Cargo.toml"), "[package]\nname = \"desktop\"\nversion = \"1.0.1\"\n\n[dependencies]\nversion = \"8.8.8\"\n");
    assert.deepEqual(checkVersions(repo).failures, []);
    await writeFile(join(repo, "Cargo.toml"), "[workspace.package]\nversion = \"1.0.1\"\n");
    await writeFile(join(repo, "desktop", "src-tauri", "Cargo.toml"), "[package]\nname = \"desktop\"\nversion.workspace = true\n");
    assert.deepEqual(checkVersions(repo).failures, []);
  } finally { await rm(repo, { recursive: true, force: true }); }
});
