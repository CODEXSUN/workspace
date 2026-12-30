import { dropTable, type Migration, sql } from "@codexsun/framework";

export const changelogVersionsMigration: Migration = {
  source: import.meta.url + "#changelogVersionsMigration",
  up: async (db) => {
    await db.schema
      .createTable("cx_changelog_versions")
      .ifNotExists()
      .addColumn("id", "integer", (column) => column.primaryKey().autoIncrement())
      .addColumn("uuid", "char(8)", (column) => column.notNull().unique())
      .addColumn("version", "varchar(32)", (column) => column.unique())
      .addColumn("period_from", "date")
      .addColumn("period_to", "date")
      .addColumn("released_at", "datetime")
      .addColumn("database_update", "boolean", (column) => column.notNull().defaultTo(false))
      .addColumn("database_text", "text", (column) => column.notNull())
      .addColumn("backup_made", "varchar(190)", (column) => column.notNull())
      .addColumn("approved_at", "datetime")
      .addColumn("created_at", "timestamp", (column) =>
        column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
      )
      .addColumn("updated_at", "timestamp", (column) =>
        column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
      )
      .execute();
    await db.schema
      .createIndex("cx_changelog_versions_period")
      .ifNotExists()
      .unique()
      .on("cx_changelog_versions")
      .columns(["period_from", "period_to"])
      .execute();
  },
  down: async (db) => dropTable(db, "cx_changelog_versions"),
};

export const changelogItemsMigration: Migration = {
  source: import.meta.url + "#changelogItemsMigration",
  up: async (db) => {
    await db.schema
      .createTable("cx_changelog_items")
      .ifNotExists()
      .addColumn("id", "integer", (column) => column.primaryKey().autoIncrement())
      .addColumn("uuid", "char(8)", (column) => column.notNull().unique())
      .addColumn("changelog_version_id", "integer", (column) =>
        column.notNull().references("cx_changelog_versions.id").onDelete("cascade"),
      )
      .addColumn("kind", "varchar(16)", (column) => column.notNull())
      .addColumn("title", "varchar(190)", (column) => column.notNull())
      .addColumn("text", "text", (column) => column.notNull())
      .addColumn("picture_file", "varchar(190)")
      .addColumn("requested_on", "date")
      .addColumn("requested_text", "text")
      .addColumn("sort_order", "integer", (column) => column.notNull().defaultTo(0))
      .addColumn("created_at", "timestamp", (column) =>
        column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
      )
      .addColumn("updated_at", "timestamp", (column) =>
        column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
      )
      .execute();
    await db.schema
      .createIndex("cx_changelog_items_version_order")
      .ifNotExists()
      .on("cx_changelog_items")
      .columns(["changelog_version_id", "sort_order"])
      .execute();
  },
  down: (db) => dropTable(db, "cx_changelog_items"),
};

export const changelogMigrations: Record<string, Migration> = {
  "040_cx_changelog_versions": changelogVersionsMigration,
  "041_cx_changelog_items": changelogItemsMigration,
};
