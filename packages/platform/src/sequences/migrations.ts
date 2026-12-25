import { dropTable, type Migration } from "@codexsun/framework";

export const sequenceMigration022: Migration = {
  source: import.meta.url + "#sequenceMigration022",
  up: async (db) => {
    await db.schema
      .createTable("cx_sequences")
      .ifNotExists()
      .addColumn("key", "varchar(32)", (column) => column.notNull())
      .addColumn("year", "smallint", (column) => column.notNull().defaultTo(0))
      .addColumn("last_value", "integer", (column) => column.notNull().defaultTo(0))
      .addPrimaryKeyConstraint("cx_sequences_pk", ["key", "year"])
      .execute();
  },
  down: (db) => dropTable(db, "cx_sequences"),
};

export const sequenceMigrations: Record<string, Migration> = {
  "022_cx_sequences": sequenceMigration022,
};
