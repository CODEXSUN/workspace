import { type Migration, sql } from "@codexsun/framework";

/**
 * Roles and permissions. A user has one role (cx_users.role). sa can do everything; other roles get the
 * permissions listed in cx_role_permissions. Modules add their permissions (<module>.view … .export) at start.
 */
export const rbacMigrations: Record<string, Migration> = {
  "010_cx_roles": async (db) => {
    await db.schema
      .createTable("cx_roles")
      .ifNotExists()
      .addColumn("id", "integer", (column) => column.primaryKey().autoIncrement())
      .addColumn("key", "varchar(32)", (column) => column.notNull().unique())
      .addColumn("name", "varchar(190)", (column) => column.notNull())
      .addColumn("created_at", "timestamp", (column) =>
        column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
      )
      .execute();
    await db
      .insertInto("cx_roles")
      .values([
        { key: "sa", name: "Super admin" },
        { key: "admin", name: "Admin" },
        { key: "user", name: "User" },
      ])
      .execute();
  },
  "011_cx_permissions": async (db) => {
    await db.schema
      .createTable("cx_permissions")
      .ifNotExists()
      .addColumn("id", "integer", (column) => column.primaryKey().autoIncrement())
      .addColumn("key", "varchar(120)", (column) => column.notNull().unique())
      .addColumn("created_at", "timestamp", (column) =>
        column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
      )
      .execute();
  },
  "012_cx_role_permissions": async (db) => {
    await db.schema
      .createTable("cx_role_permissions")
      .ifNotExists()
      .addColumn("role_key", "varchar(32)", (column) => column.notNull())
      .addColumn("permission_key", "varchar(120)", (column) => column.notNull())
      .addPrimaryKeyConstraint("cx_role_permissions_pk", ["role_key", "permission_key"])
      .execute();
  },
};
