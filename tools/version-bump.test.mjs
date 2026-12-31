import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { auditDatabaseReleaseHistory, bumpNextVersion, bumpPatch, changedFilesSinceRelease, describeBump, findWorkspacePackageFiles, lastReleaseCommit } from "./version-bump.mjs";
import { checkVersions } from "./check-versions.mjs";

function historyFixture({ withModuleRegistry = true, unmarkedInitial = false, initialDatabase = false } = {}) {
  const root = mkdtempSync(resolve(tmpdir(), "release-history-"));
  const put = (file, body) => { mkdirSync(resolve(root, file, ".."), { recursive: true }); writeFileSync(resolve(root, file), body); };
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
  const changelog = (version, reference, title, changes, databaseUpdate = false) => [
    "# Changelog", "", "## Version State", `Current version: ${version}`, `Release tag: v-${version}`, `Changelog label: v ${version}`, `Reference: #${reference}`, "",
    `## v-${version}`, `### [v ${version}] 2026-12-28 12:00 pm - ${title}`, "", "#### Database Changes", "", `- Database update: ${databaseUpdate ? "Yes" : "No"}.`,
    ...(databaseUpdate ? ["- Migration: Add the task-created fixture migration.", "- Existing data: Existing rows remain unchanged."] : []), "",
    "#### App Codebase Changes", "", ...changes.map((line) => `- ${line}`), "",
  ].join("\n");
  put("package.json", JSON.stringify({ name: "logic3s-fixture", version: "1.0.3" }));
  put("cx.app.json", JSON.stringify(withModuleRegistry
    ? { entities: [{ kind: "module", slug: "unit" }] }
    : { id: "gallery", name: "gallery", version: "1.0.3" }));
  put("api/src/server.ts", "import { appMigrations } from './modules/index.ts';\n");
  put("api/src/modules/index.ts", "export const appModules = ['unit'];\n");
  put("api/src/migrations.ts", "export { appMigrations } from './modules/index.ts';\n");
  put("api/src/modules/unit/unit.migration.ts", "export const unitMigration = { up() {}, down() {} };\n");
  put("assist/documentation/CHANGELOG.md", changelog("1.0.3", "3", "Accepted baseline", ["Existing release."], initialDatabase));
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Release History Test");
  git("config", "user.email", "release-history@example.invalid");
  git("add", ".");
  git("commit", "-qm", unmarkedInitial ? "Initial generated app" : "#3 - Accepted baseline");
  git("checkout", "-qb", "candidate");
  return { root, put, git, changelog };
}

function retireRuntime(fixture, { extraDatabaseFile = false, partial = false, malformedLog = false } = {}) {
  const { root, put, git, changelog } = fixture;
  rmSync(resolve(root, "api/src/modules/unit/unit.migration.ts"));
  if (!partial) {
    rmSync(resolve(root, "api/src/modules/index.ts"));
    rmSync(resolve(root, "api/src/migrations.ts"));
    rmSync(resolve(root, "api/src/server.ts"));
    put("cx.app.json", JSON.stringify({ entities: [] }));
  }
  if (extraDatabaseFile) put("api/src/database/migrations/101_actual-change.ts", "export const appliedSchemaChange = true;\n");
  put("package.json", JSON.stringify({ name: "logic3s-fixture", version: "1.0.4" }));
  const log = changelog("1.0.4", "4", "Retire local API and preserve data", [
    "Remove the retired local API from the active tree.",
    "Existing databases and historical Git refs are retained.",
  ]);
  put("assist/documentation/CHANGELOG.md", malformedLog ? log.replace("- Database update: No.", "- Database change: Unknown.") : log);
  git("add", "-A");
  git("commit", "-qm", "#4 - Retire local API and preserve data");
}

function followupRelease(fixture, { addMigration = false, databaseUpdate = false } = {}) {
  const { put, git, changelog } = fixture;
  if (addMigration) put("api/src/database/migrations/102_new-change.ts", "export const newSchemaChange = true;\n");
  else put("web/src/app.tsx", "export const app = 'Frappe';\n");
  put("package.json", JSON.stringify({ name: "logic3s-fixture", version: "1.0.6" }));
  put("assist/documentation/CHANGELOG.md", changelog("1.0.6", "6", "Follow-up release", ["Frappe-only source update."], databaseUpdate));
  git("add", "-A");
  git("commit", "-qm", "#6 - Follow-up release");
}

test("uses the fetched origin release when the local main ref is stale", () => {
  const fixture = historyFixture();
  try {
    fixture.put("packages/framework/src/database/columns.ts", "export const timestampColumn = true;\n");
    fixture.put("package.json", JSON.stringify({ name: "logic3s-fixture", version: "1.0.4" }));
    fixture.put("assist/documentation/CHANGELOG.md", fixture.changelog("1.0.4", "4", "Column mapping helpers", ["Add timestamp column mapping."]));
    fixture.git("add", "-A");
    fixture.git("commit", "-qm", "#4 - Column mapping helpers");
    fixture.git("update-ref", "refs/remotes/origin/main", "HEAD");

    const upstreamRelease = execFileSync("git", ["rev-parse", "HEAD"], { cwd: fixture.root, encoding: "utf8" }).trim();
    assert.equal(lastReleaseCommit(fixture.root), upstreamRelease);
    assert.deepEqual(auditDatabaseReleaseHistory(fixture.root).failures, []);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});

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
    const result = bumpNextVersion(root, "Add release summary", {
      migration: "apps/desktop/migrations/001-add-table.sql",
      existingData: "Existing rows are unchanged.",
      points: ["Add the shared release summary."],
    });
    assert.equal(result.nextVersion, "1.0.2");
    assert.equal(result.reference, "2");
    assert.equal(result.databaseUpdate.hasUpdate, true);
    assert.equal(JSON.parse(readFileSync(resolve(root, "shared/package.json"), "utf8")).version, "1.0.2");
    assert.equal(JSON.parse(readFileSync(resolve(root, "apps/desktop/package.json"), "utf8")).dependencies["@codexsun/shared"], "^1.0.2");
    assert.equal(JSON.parse(readFileSync(resolve(root, "apps/desktop/src-tauri/tauri.conf.json"), "utf8")).version, "1.0.2");
    assert.match(readFileSync(resolve(root, "apps/desktop/src-tauri/Cargo.toml"), "utf8"), /^version = "1\.0\.2"$/mu);
    assert.match(readFileSync(resolve(root, "pnpm-lock.yaml"), "utf8"), /specifier: \^1\.0\.2/u);
    assert.match(readFileSync(resolve(root, "assist/documentation/CHANGELOG.md"), "utf8"), /Reference: #2[\s\S]*Database update: Yes\./u);
    assert.match(readFileSync(resolve(root, "assist/documentation/CHANGELOG.md"), "utf8"), /Migration: apps\/desktop\/migrations\/001-add-table\.sql[\s\S]*Existing data: Existing rows are unchanged\.[\s\S]*Add the shared release summary\./u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("release history checks every outgoing interval and recognizes only the documented complete runtime retirement", () => {
  const fixture = historyFixture();
  try {
    assert.deepEqual(auditDatabaseReleaseHistory(fixture.root).failures, []); // Accepted #3 history is not re-litigated.
    retireRuntime(fixture);
    followupRelease(fixture);
    const audit = auditDatabaseReleaseHistory(fixture.root);
    assert.deepEqual(audit.failures, []);
    assert.deepEqual(audit.intervals.map((interval) => interval.reference), ["4", "6"]);
    assert.deepEqual(audit.intervals.map((interval) => interval.files), [[], []]);
    assert.deepEqual(checkVersions(fixture.root).failures, []);
    assert.deepEqual(changedFilesSinceRelease(fixture.root), []);
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
});

test("ordinary hash-prefixed task subjects stay inside the next release interval", () => {
  const fixture = historyFixture();
  try {
    const taskMigration = "api/src/database/migrations/101_task-created.ts";
    fixture.put(taskMigration, "export const taskMigration = true;\n");
    fixture.git("add", "-A");
    fixture.git("commit", "-qm", "#299 calculate machine hours from run times");
    followupRelease(fixture, { databaseUpdate: true });

    const audit = auditDatabaseReleaseHistory(fixture.root);
    assert.deepEqual(audit.failures, []);
    assert.deepEqual(audit.intervals.map((interval) => interval.reference), ["6"]);
    assert.deepEqual(audit.intervals[0].files, [taskMigration]);
    assert.equal(audit.intervals[0].update, true);
    assert.deepEqual(checkVersions(fixture.root).failures, []);
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
});

test("a canonical changelog correction remains a release boundary without a version bump", () => {
  const fixture = historyFixture();
  try {
    fixture.put("assist/documentation/CHANGELOG.md", fixture.changelog("1.0.3", "3", "Accepted baseline", ["Correct the accepted release details."]));
    fixture.git("add", "-A");
    fixture.git("commit", "-qm", "#3 - Accepted baseline");
    const audit = auditDatabaseReleaseHistory(fixture.root);
    assert.deepEqual(audit.failures, []);
    assert.deepEqual(audit.intervals.map((interval) => interval.reference), ["3"]);
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
});

test("a malformed hash-prefixed release with version metadata still fails closed", () => {
  const fixture = historyFixture();
  try {
    fixture.put("package.json", JSON.stringify({ name: "logic3s-fixture", version: "1.0.4" }));
    fixture.put("assist/documentation/CHANGELOG.md", fixture.changelog("1.0.4", "4", "Malformed release title", ["Release metadata changed."]));
    fixture.git("add", "-A");
    fixture.git("commit", "-qm", "#4 Malformed release title");
    const audit = auditDatabaseReleaseHistory(fixture.root);
    assert.ok(audit.failures.some((failure) => failure.includes("Malformed release subject") && failure.includes("#4 Malformed release title")));
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
});

test("a migration in an earlier outgoing release cannot be hidden by a later release subject", () => {
  const fixture = historyFixture();
  try {
    retireRuntime(fixture, { extraDatabaseFile: true });
    followupRelease(fixture);
    const audit = auditDatabaseReleaseHistory(fixture.root);
    assert.ok(audit.failures.some((failure) => failure.includes("Release #4 says Database update: No")));
    assert.ok(audit.intervals.some((interval) => interval.reference === "4" && interval.files.includes("api/src/database/migrations/101_actual-change.ts")));
    assert.ok(checkVersions(fixture.root).failures.some((failure) => failure.includes("Release #4 says Database update: No")));
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
});

test("partial runtime retirement and active registry changes remain database-affecting", () => {
  const partial = historyFixture();
  try {
    retireRuntime(partial, { partial: true });
    assert.ok(auditDatabaseReleaseHistory(partial.root).failures.some((failure) => failure.includes("Release #4 says Database update: No")));
  } finally { rmSync(partial.root, { recursive: true, force: true }); }

  const registry = historyFixture();
  try {
    const config = JSON.parse(readFileSync(resolve(registry.root, "cx.app.json"), "utf8"));
    config.entities.push({ kind: "module", slug: "area" });
    registry.put("cx.app.json", JSON.stringify(config));
    registry.put("package.json", JSON.stringify({ name: "logic3s-fixture", version: "1.0.4" }));
    registry.put("assist/documentation/CHANGELOG.md", registry.changelog("1.0.4", "4", "Register another module", ["Add a module."]));
    registry.git("add", "-A");
    registry.git("commit", "-qm", "#4 - Register another module");
    assert.ok(auditDatabaseReleaseHistory(registry.root).failures.some((failure) => failure.includes("cx.app.json")));
  } finally { rmSync(registry.root, { recursive: true, force: true }); }
});

test("version-only cx.app.json changes without an entities field are not database changes", () => {
  const fixture = historyFixture({ withModuleRegistry: false });
  try {
    fixture.put("cx.app.json", JSON.stringify({ id: "gallery", name: "gallery", version: "1.0.4" }));
    fixture.put("package.json", JSON.stringify({ name: "logic3s-fixture", version: "1.0.4" }));
    fixture.put("assist/documentation/CHANGELOG.md", fixture.changelog("1.0.4", "4", "Version-only gallery release", ["Update gallery version."]));
    fixture.git("add", "-A");
    fixture.git("commit", "-qm", "#4 - Version-only gallery release");
    const audit = auditDatabaseReleaseHistory(fixture.root);
    assert.deepEqual(audit.failures, []);
    assert.deepEqual(audit.intervals.map((interval) => interval.files), [[]]);
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
});

test("invalid or unreadable cx.app.json registries remain database-affecting", () => {
  const invalidConfigs = ["{ malformed", "null", "[]", "\"gallery\"", JSON.stringify({ entities: null }), JSON.stringify({ entities: "modules" })];
  for (const invalidConfig of invalidConfigs) {
    const fixture = historyFixture({ withModuleRegistry: false });
    try {
      fixture.put("cx.app.json", invalidConfig);
      fixture.put("package.json", JSON.stringify({ name: "logic3s-fixture", version: "1.0.4" }));
      fixture.put("assist/documentation/CHANGELOG.md", fixture.changelog("1.0.4", "4", "Invalid gallery registry", ["Change invalid registry fixture."]));
      fixture.git("add", "-A");
      fixture.git("commit", "-qm", "#4 - Invalid gallery registry");
      assert.ok(auditDatabaseReleaseHistory(fixture.root).failures.some((failure) => failure.includes("cx.app.json")), invalidConfig);
    } finally { rmSync(fixture.root, { recursive: true, force: true }); }
  }

  const unreadable = historyFixture({ withModuleRegistry: false });
  try {
    rmSync(resolve(unreadable.root, "cx.app.json"));
    unreadable.put("package.json", JSON.stringify({ name: "logic3s-fixture", version: "1.0.4" }));
    unreadable.put("assist/documentation/CHANGELOG.md", unreadable.changelog("1.0.4", "4", "Missing gallery registry", ["Remove the registry fixture."]));
    unreadable.git("add", "-A");
    unreadable.git("commit", "-qm", "#4 - Missing gallery registry");
    assert.ok(auditDatabaseReleaseHistory(unreadable.root).failures.some((failure) => failure.includes("cx.app.json")));
  } finally { rmSync(unreadable.root, { recursive: true, force: true }); }
});

test("new migration files and dirty edits after the latest boundary are detected", () => {
  const added = historyFixture();
  try {
    retireRuntime(added);
    followupRelease(added);
    added.put("api/src/database/migrations/103_after-release.ts", "export const lateChange = true;\n");
    const audit = auditDatabaseReleaseHistory(added.root);
    assert.ok(audit.failures.some((failure) => failure.includes("Latest release #6 says Database update: No")));
    assert.ok(audit.pending.includes("api/src/database/migrations/103_after-release.ts"));
  } finally { rmSync(added.root, { recursive: true, force: true }); }

  const edited = historyFixture();
  try {
    edited.put("api/src/modules/unit/unit.migration.ts", "export const unitMigration = { up() { alterSchema(); }, down() {} };\n");
    assert.ok(auditDatabaseReleaseHistory(edited.root).failures.some((failure) => failure.includes("Latest release #3 says Database update: No")));
  } finally { rmSync(edited.root, { recursive: true, force: true }); }
});

test("first release audits the initial schema instead of requiring a previous marker", () => {
  const fixture = historyFixture({ unmarkedInitial: true, initialDatabase: true });
  try {
    assert.equal(describeBump(fixture.root).databaseUpdate.hasUpdate, true);
    assert.ok(changedFilesSinceRelease(fixture.root).includes("api/src/modules/unit/unit.migration.ts"));
    assert.deepEqual(checkVersions(fixture.root).failures, []);
    const audit = auditDatabaseReleaseHistory(fixture.root);
    assert.deepEqual(audit.failures, []);
    assert.ok(audit.pending.includes("api/src/modules/unit/unit.migration.ts"));
    assert.ok(audit.pending.includes("api/src/modules/index.ts"));
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
});

test("unmarked initial schema cannot be hidden under Database update No", () => {
  const fixture = historyFixture({ unmarkedInitial: true });
  try {
    assert.equal(describeBump(fixture.root).databaseUpdate.hasUpdate, true);
    assert.ok(checkVersions(fixture.root).failures.some(message => message.includes("Database update: No")));
    assert.ok(auditDatabaseReleaseHistory(fixture.root).pending.includes("api/src/modules/unit/unit.migration.ts"));
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
});

test("bootstrap checks every outgoing release, then counts only later migration edits", () => {
  const fixture = historyFixture({ unmarkedInitial: true, initialDatabase: true });
  try {
    fixture.put("package.json", JSON.stringify({ name: "logic3s-fixture", version: "1.0.4" }));
    fixture.put("assist/documentation/CHANGELOG.md", fixture.changelog("1.0.4", "4", "First marked release", ["Initial schema declared."], true));
    fixture.git("add", "."); fixture.git("commit", "-qm", "#4 - First marked release");
    followupRelease(fixture);
    let audit = auditDatabaseReleaseHistory(fixture.root);
    assert.deepEqual(audit.failures, []);
    assert.equal(audit.intervals.length, 2);
    assert.equal(audit.intervals[0].from, null);
    assert.ok(audit.intervals[0].files.includes("api/src/modules/unit/unit.migration.ts"));
    assert.deepEqual(audit.intervals[1].files, []);
    assert.equal(describeBump(fixture.root).databaseUpdate.hasUpdate, false);
    fixture.put("api/src/modules/unit/unit.migration.ts", "export const unitMigration = { up() { alterSchema(); }, down() {} };\n");
    audit = auditDatabaseReleaseHistory(fixture.root);
    assert.ok(audit.failures.some(message => message.includes("Latest release #6 says Database update: No")));
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
});

test("a later release cannot cover an undeclared first-release migration", () => {
  const fixture = historyFixture({ unmarkedInitial: true });
  try {
    fixture.put("package.json", JSON.stringify({ name: "logic3s-fixture", version: "1.0.4" }));
    fixture.put("assist/documentation/CHANGELOG.md", fixture.changelog("1.0.4", "4", "Undeclared schema", ["Incorrectly calls this code only."]));
    fixture.git("add", "."); fixture.git("commit", "-qm", "#4 - Undeclared schema");
    followupRelease(fixture);
    assert.ok(auditDatabaseReleaseHistory(fixture.root).failures.some(message => message.includes("Release #4 says Database update: No")));
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
});

test("an unmarked later main version is not silently trusted as a release boundary", () => {
  const fixture = historyFixture();
  try {
    fixture.git("checkout", "main");
    fixture.put("api/src/database/migrations/101_unmarked.ts", "export const unmarkedMigration = true;\n");
    fixture.put("package.json", JSON.stringify({ name: "logic3s-fixture", version: "1.1.0" }));
    fixture.put("assist/documentation/CHANGELOG.md", fixture.changelog("1.1.0", "1.0", "Unmarked app work", ["Added a table."], true));
    fixture.git("add", "."); fixture.git("commit", "-qm", "T632 app work without release marker");
    fixture.git("checkout", "-qb", "next-release");
    fixture.put("package.json", JSON.stringify({ name: "logic3s-fixture", version: "1.1.1" }));
    fixture.put("assist/documentation/CHANGELOG.md", fixture.changelog("1.1.1", "1.1", "Code-only menu", ["No new schema in this commit."]));
    fixture.git("add", "."); fixture.git("commit", "-qm", "#1.1 - Code-only menu");
    const audit = auditDatabaseReleaseHistory(fixture.root);
    assert.ok(audit.failures.some(message => message.includes("Release #1.1 says Database update: No")));
    assert.ok(audit.intervals[0].files.includes("api/src/database/migrations/101_unmarked.ts"));
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
});

test("missing release baselines and malformed interval changelogs fail closed", () => {
  const missing = mkdtempSync(resolve(tmpdir(), "release-history-missing-"));
  try {
    mkdirSync(resolve(missing, "assist/documentation"), { recursive: true });
    writeFileSync(resolve(missing, "package.json"), JSON.stringify({ name: "missing-history", version: "1.0.1" }));
    const git = (...args) => execFileSync("git", args, { cwd: missing, stdio: "ignore" });
    git("init", "-q", "-b", "main");
    git("config", "user.name", "Release History Test");
    git("config", "user.email", "release-history@example.invalid");
    git("add", "."); git("commit", "-qm", "Initial commit");
    assert.ok(auditDatabaseReleaseHistory(missing).failures.some((failure) => failure.includes("accepted release baseline")));
  } finally { rmSync(missing, { recursive: true, force: true }); }

  const malformed = historyFixture();
  try {
    retireRuntime(malformed, { malformedLog: true });
    assert.ok(auditDatabaseReleaseHistory(malformed.root).failures.some((failure) => failure.includes("valid Database update declaration")));
  } finally { rmSync(malformed.root, { recursive: true, force: true }); }
});

test("an accepted main release that is not an ancestor fails closed", () => {
  const fixture = historyFixture();
  try {
    fixture.git("checkout", "main");
    fixture.put("package.json", JSON.stringify({ name: "logic3s-fixture", version: "1.0.4" }));
    fixture.put("assist/documentation/CHANGELOG.md", fixture.changelog("1.0.4", "4", "Accepted main release", ["Existing release."]));
    fixture.git("add", "-A");
    fixture.git("commit", "-qm", "#4 - Accepted main release");
    fixture.git("checkout", "candidate");
    assert.ok(auditDatabaseReleaseHistory(fixture.root).failures.some((failure) => failure.includes("not an ancestor of HEAD")));
    assert.throws(() => describeBump(fixture.root), /not an ancestor of HEAD/u);
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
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
