import {
  COMMON_COLUMNS,
  dropColumns,
  dropTable,
  extendTable,
  type Migration,
  sql,
} from "@codexsun/framework";

export const authMigration001: Migration = {
  source: import.meta.url + "#authMigration001",
  up: async (db) => {
    await db.schema
      .createTable("cx_users")
      .ifNotExists()
      .addColumn("id", "integer", (column) => column.primaryKey().autoIncrement())
      .addColumn("uuid", "char(8)", (column) => column.notNull().unique())
      .addColumn("email", "varchar(190)", (column) => column.notNull().unique())
      .addColumn("name", "varchar(190)", (column) => column.notNull())
      .addColumn("role", "varchar(32)", (column) => column.notNull().defaultTo("user"))
      .addColumn("password_hash", "varchar(255)", (column) => column.notNull())
      .addColumn("status", "varchar(16)", (column) => column.notNull().defaultTo("active"))
      .addColumn("created_at", "timestamp", (column) =>
        column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
      )
      .addColumn("updated_at", "timestamp", (column) =>
        column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
      )
      .execute();
  },
  down: (db) => dropTable(db, "cx_users"),
};

export const authMigration002: Migration = {
  source: import.meta.url + "#authMigration002",
  up: async (db) => {
    await db.schema
      .createTable("cx_sessions")
      .ifNotExists()
      .addColumn("id", "integer", (column) => column.primaryKey().autoIncrement())
      .addColumn("token_hash", "char(64)", (column) => column.notNull().unique())
      .addColumn("user_id", "integer", (column) => column.notNull())
      .addColumn("expires_at", "timestamp", (column) => column.notNull())
      .addColumn("created_at", "timestamp", (column) =>
        column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
      )
      .execute();
  },
  down: (db) => dropTable(db, "cx_sessions"),
};

export const authMigration003: Migration = {
  source: import.meta.url + "#authMigration003",
  up: (db) => extendTable(db, "cx_users", []),
  down: (db) =>
    dropColumns(
      db,
      "cx_users",
      COMMON_COLUMNS.map(([name]) => name),
    ),
};

/** Platform tables use the cx_ prefix so many apps can share one stack database. */
export const authMigrations: Record<string, Migration> = {
  "001_cx_users": authMigration001,
  "002_cx_sessions": authMigration002,
  // Users get every common column (is_active, created_by, updated_by, deleted_at …) like any other table.
  "003_cx_users_common": authMigration003,
};
