import { createBaseTable, type Migration } from "@codexsun/framework";

/** Table texlabs_samples (app-unique name, so many apps can share one stack database). Add a new migration for later changes. */
export const samplesMigration: Migration = (db) =>
  createBaseTable(db, "texlabs_samples", (table) =>
    table
      .addColumn("code", "varchar(190)", (c) => c.notNull())
      .addColumn("customer", "varchar(190)", (c) => c.notNull())
      .addColumn("received_on", "date", (c) => c.notNull())
      .addColumn("status", "varchar(32)", (c) => c.notNull().defaultTo("received"))
      .addColumn("notes", "text"),
  );
