import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { bumpPatch, describeBump, findWorkspacePackageFiles } from "./version-bump.mjs";

test("bumps only a complete three-part numeric version", () => {
  assert.equal(bumpPatch("1.0.55"), "1.0.56");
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
