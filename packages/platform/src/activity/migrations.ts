import { type Migration, sql } from "@codexsun/framework";

/** cx_activity: one line per change of any record (create, update, delete, restore). Never edited or deleted. */
export const activityMigrations: Record<string, Migration> = {
  "020_cx_activity": async (db) => {
    await db.schema
      .createTable("cx_activity")
      .ifNotExists()
      .addColumn("id", "integer", (column) => column.primaryKey().autoIncrement())
      .addColumn("uuid", "char(8)", (column) => column.notNull().unique())
      .addColumn("table_name", "varchar(64)", (column) => column.notNull())
      .addColumn("record_uuid", "char(8)", (column) => column.notNull())
      .addColumn("action", "varchar(16)", (column) => column.notNull())
      .addColumn("changes", "text", (column) => column.notNull())
      .addColumn("snapshot", sql`mediumtext`)
      .addColumn("actor_uuid", "char(8)")
      .addColumn("actor_name", "varchar(190)", (column) => column.notNull())
      .addColumn("ip", "varchar(64)")
      .addColumn("created_at", "timestamp", (column) =>
        column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
      )
      .execute();
    await db.schema
      .createIndex("cx_activity_record")
      .on("cx_activity")
      .columns(["table_name", "record_uuid"])
      .execute();
  },
};
