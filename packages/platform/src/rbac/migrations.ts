import { dropTable, type Migration, sql } from "@codexsun/framework";

export const rbacMigration010: Migration = {
  source: import.meta.url + "#rbacMigration010",
  up: async (db) => {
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
  down: (db) => dropTable(db, "cx_roles"),
};

export const rbacMigration011: Migration = {
  source: import.meta.url + "#rbacMigration011",
  up: async (db) => {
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
  down: (db) => dropTable(db, "cx_permissions"),
};

export const rbacMigration012: Migration = {
  source: import.meta.url + "#rbacMigration012",
  up: async (db) => {
    await db.schema
      .createTable("cx_role_permissions")
      .ifNotExists()
      .addColumn("role_key", "varchar(32)", (column) => column.notNull())
      .addColumn("permission_key", "varchar(120)", (column) => column.notNull())
      .addPrimaryKeyConstraint("cx_role_permissions_pk", ["role_key", "permission_key"])
      .execute();
  },
  down: (db) => dropTable(db, "cx_role_permissions"),
};

export const rbacMigration013: Migration = {
  source: import.meta.url + "#rbacMigration013",
  up: async (db) => {
    await db.schema
      .alterTable("cx_role_permissions")
      .addColumn("is_allowed", "boolean", (column) => column.notNull().defaultTo(true))
      .execute();
  },
  down: async (db) => {
    await db.schema.alterTable("cx_role_permissions").dropColumn("is_allowed").execute();
  },
};

/**
 * Roles and permissions. A user has one role (cx_users.role). sa can do everything; other roles get the
 * permissions listed in cx_role_permissions. Modules add their permissions (<module>.view … .export) at start.
 */
export const rbacMigrations: Record<string, Migration> = {
  "010_cx_roles": rbacMigration010,
  "011_cx_permissions": rbacMigration011,
  "012_cx_role_permissions": rbacMigration012,
  "013_cx_role_permission_state": rbacMigration013,
};
