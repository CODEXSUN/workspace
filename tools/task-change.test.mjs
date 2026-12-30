import assert from "node:assert/strict";
import test from "node:test";
import { parseTaskChange, taskChangePaths } from "./task-change.mjs";

test("task change file requires title, database answer, and release points", () => {
  const change = parseTaskChange(
    "assist/changes/T580.md",
    [
      "Title: One small release",
      "Database: No",
      "",
      "Points:",
      "- Keep release metadata out of worker branches.",
    ].join("\n"),
  );
  assert.deepEqual(change, {
    task: "T580",
    title: "One small release",
    database: "no",
    migration: null,
    existingData: null,
    points: ["Keep release metadata out of worker branches."],
  });
  assert.throws(
    () => parseTaskChange("assist/changes/T580.md", "Title: Missing details\nPoints:\n- One"),
    /add 'Database: Yes' or 'Database: No'/u,
  );
  assert.throws(
    () =>
      parseTaskChange("assist/changes/T580.md", "Title: DB change\nDatabase: Yes\nPoints:\n- One"),
    /Migration and Existing data/u,
  );
  assert.throws(
    () => parseTaskChange("assist/changes/580.md", "Title: Bad path\nDatabase: No\nPoints:\n- One"),
    /T<n>\.md/u,
  );
});

test("task change file records migration and existing-data notes when database changes", () => {
  const change = parseTaskChange(
    "assist/changes/T9.md",
    [
      "Title: Add table",
      "Database: Yes",
      "Migration: apps/sample/migrations/001-add-table.sql",
      "Existing data: Existing rows are unchanged.",
      "Points:",
      "* Add the new optional lookup table.",
    ].join("\n"),
  );
  assert.equal(change.database, "yes");
  assert.equal(change.migration, "apps/sample/migrations/001-add-table.sql");
  assert.equal(change.existingData, "Existing rows are unchanged.");
});

test("task change path selection only accepts canonical task files", () => {
  assert.deepEqual(
    taskChangePaths([
      "assist/changes/T2.md",
      "assist/changes/T01.md",
      "assist/changes/README.md",
      "elsewhere/T3.md",
    ]),
    ["assist/changes/T01.md", "assist/changes/T2.md"],
  );
});
