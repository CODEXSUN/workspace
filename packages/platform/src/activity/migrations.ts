import { dropColumns, dropTable, extendTable, type Migration, sql } from "@codexsun/framework";

export const activityMigration020: Migration = {
  source: import.meta.url + "#activityMigration020",
  up: async (db) => {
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
  down: (db) => dropTable(db, "cx_activity"),
};

export const activityMigration021: Migration = {
  source: import.meta.url + "#activityMigration021",
  up: async (db) => {
    await db.schema
      .createIndex("cx_activity_table")
      .ifNotExists()
      .on("cx_activity")
      .column("table_name")
      .execute();
    await db.schema
      .createIndex("cx_activity_actor")
      .ifNotExists()
      .on("cx_activity")
      .column("actor_uuid")
      .execute();
  },
  down: async (db) => {
    await db.schema.dropIndex("cx_activity_table").on("cx_activity").ifExists().execute();
    await db.schema.dropIndex("cx_activity_actor").on("cx_activity").ifExists().execute();
  },
};

export const activityMigration022: Migration = {
  source: import.meta.url + "#activityMigration022",
  up: (db) => extendTable(db, "cx_activity", [["firm_id", "integer", undefined, { index: true }]]),
  down: (db) => dropColumns(db, "cx_activity", ["firm_id"]),
};

/** cx_activity: one line per change of any record (create, update, delete, restore). Never edited or deleted. */
export const activityMigrations: Record<string, Migration> = {
  "020_cx_activity": activityMigration020,
  // The activity page filters by table and by who, newest first; InnoDB keeps the id in every index, so these
  // also serve "order by id desc" without sorting. cx_activity grows fastest: see the archive note in the README.
  "021_cx_activity_indexes": activityMigration021,
  "022_cx_activity_firm": activityMigration022,
};
