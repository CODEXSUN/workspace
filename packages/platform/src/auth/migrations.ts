import { type Migration, sql } from "@codexsun/framework";

/** Platform tables use the cx_ prefix so many apps can share one stack database. */
export const authMigrations: Record<string, Migration> = {
  "001_cx_users": async (db) => {
    await db.schema
      .createTable("cx_users")
      .ifNotExists()
      .addColumn("id", "integer", (column) => column.primaryKey().autoIncrement())
      .addColumn("uuid", "char(36)", (column) => column.notNull().unique())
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
  "003_cx_users_soft_delete": async (db) => {
    await db.schema.alterTable("cx_users").addColumn("deleted_at", "timestamp").execute();
  },
  "002_cx_sessions": async (db) => {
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
};
