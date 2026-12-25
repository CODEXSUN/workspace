import { dropTable, type Migration, sql } from "@codexsun/framework";

export const fileMigration023: Migration = {
  source: import.meta.url + "#fileMigration023",
  up: async (db) => {
    await db.schema
      .createTable("cx_files")
      .ifNotExists()
      .addColumn("id", "integer", (c) => c.primaryKey().autoIncrement())
      .addColumn("uuid", "char(36)", (c) => c.notNull().unique())
      .addColumn("module", "varchar(64)", (c) => c.notNull())
      .addColumn("record_uuid", "char(8)")
      .addColumn("field", "varchar(190)", (c) => c.notNull())
      .addColumn("row_uuid", "char(8)")
      .addColumn("name", "varchar(190)", (c) => c.notNull())
      .addColumn("type", "varchar(64)", (c) => c.notNull())
      .addColumn("size", "bigint", (c) => c.notNull())
      .addColumn("hash", "char(64)", (c) => c.notNull())
      .addColumn("uploaded_by", "char(8)", (c) => c.notNull())
      .addColumn("attached_at", "datetime")
      .addColumn("linked", "boolean", (c) => c.notNull().defaultTo(false))
      .addColumn("delete_on", "datetime")
      .addColumn("locked_at", "datetime")
      .addColumn("lock_reason", "varchar(190)")
      .addColumn("is_active", "boolean", (c) => c.notNull().defaultTo(true))
      .addColumn("created_by", "char(8)")
      .addColumn("updated_by", "char(8)")
      .addColumn("created_at", "timestamp", (c) => c.notNull().defaultTo(sql`CURRENT_TIMESTAMP`))
      .addColumn("updated_at", "timestamp", (c) => c.notNull().defaultTo(sql`CURRENT_TIMESTAMP`))
      .addColumn("deleted_at", "timestamp")
      .execute();
    for (const columns of [["module", "record_uuid"], ["delete_on"], ["attached_at", "created_at"]])
      await db.schema
        .createIndex("cx_files_" + columns.join("_"))
        .ifNotExists()
        .on("cx_files")
        .columns(columns)
        .execute();
  },
  down: (db) => dropTable(db, "cx_files"),
};

export const fileMigrations: Record<string, Migration> = {
  "023_cx_files": fileMigration023,
};
