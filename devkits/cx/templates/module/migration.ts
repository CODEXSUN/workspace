import { createBaseTable, type Migration } from "@codexsun/framework";

/** Table {{TABLE}} (app-unique name, so many apps can share one stack database). Add a new migration for later changes. */
export const {{CAMEL}}Migration: Migration = (db) =>
  createBaseTable(db, "{{TABLE}}", (table) =>
    table
{{COLUMNS_BUILD}},
  );
