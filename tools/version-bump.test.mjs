import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { bumpPatch, describeBump, findWorkspacePackageFiles } from "./version-bump.mjs";

test("bumps only a complete three-part numeric version", () => {
  assert.equal(bumpPatch("1.0.55"), "1.0.56");
  assert.throws(() => bumpPatch("1.0.55beta"), /Unsupported version format/u);
  assert.throws(() => bumpPatch("1.0"), /Unsupported version format/u);
  assert.throws(() => bumpPatch("1.0.5.5"), /Unsupported version format/u);
});

test("workspace package list covers the root and the three current packages", () => {
  const root = resolve(import.meta.dirname, "..");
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
});
