import type { BaseRecord } from "@codexsun/contracts";
import {
  dropColumns,
  extendTable,
  type Migration,
  type ModuleDefinition,
  physicalTable,
  sql,
} from "@codexsun/framework";

export const firmMigration030: Migration = {
  source: import.meta.url + "#firmMigration030",
  up: async (db) => {
    await db.schema
      .createTable("cx_firms")
      .ifNotExists()
      .addColumn("id", "integer", (column) => column.primaryKey().autoIncrement())
      .addColumn("uuid", "char(8)", (column) => column.notNull().unique())
      .addColumn("name", "varchar(190)", (column) => column.notNull())
      .addColumn("code", "varchar(32)", (column) => column.notNull().unique())
      .addColumn("state", "varchar(64)", (column) => column.notNull())
      .addColumn("gstin", "varchar(32)", (column) => column.notNull())
      .addColumn("is_active", "boolean", (column) => column.notNull().defaultTo(true))
      .addColumn("created_at", "timestamp", (column) =>
        column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
      )
      .addColumn("updated_at", "timestamp", (column) =>
        column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
      )
      .addColumn("deleted_at", "timestamp")
      .execute();
  },
  down: (db) => db.schema.dropTable("cx_firms").ifExists().execute(),
};

export const firmMigration031: Migration = {
  source: import.meta.url + "#firmMigration031",
  up: async (db) => {
    await db.schema
      .createTable("cx_firm_memberships")
      .ifNotExists()
      .addColumn("id", "integer", (column) => column.primaryKey().autoIncrement())
      .addColumn("uuid", "char(8)", (column) => column.notNull().unique())
      .addColumn("firm_id", "integer", (column) => column.notNull())
      .addColumn("user_id", "integer", (column) => column.notNull())
      .addColumn("role", "varchar(32)", (column) => column.notNull())
      .addColumn("is_active", "boolean", (column) => column.notNull().defaultTo(true))
      .addColumn("created_at", "timestamp", (column) =>
        column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
      )
      .addColumn("updated_at", "timestamp", (column) =>
        column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
      )
      .addColumn("deleted_at", "timestamp")
      .addUniqueConstraint("cx_firm_memberships_user_firm", ["user_id", "firm_id"])
      .execute();
    await db.schema
      .createIndex("cx_firm_memberships_firm")
      .ifNotExists()
      .on("cx_firm_memberships")
      .column("firm_id")
      .execute();
    await db.schema
      .createIndex("cx_firm_memberships_user")
      .ifNotExists()
      .on("cx_firm_memberships")
      .column("user_id")
      .execute();
  },
  down: (db) => db.schema.dropTable("cx_firm_memberships").ifExists().execute(),
};

export const firmMigration032: Migration = {
  source: import.meta.url + "#firmMigration032",
  up: (db) => extendTable(db, "cx_sessions", [["firm_id", "integer", undefined, { index: true }]]),
  down: (db) => dropColumns(db, "cx_sessions", ["firm_id"]),
};

export const firmMigration033: Migration = {
  source: import.meta.url + "#firmMigration033",
  up: (db) => extendTable(db, "cx_files", [["firm_id", "integer", undefined, { index: true }]]),
  down: (db) => dropColumns(db, "cx_files", ["firm_id"]),
};

/** App migrations generated from each module's single firmScoped marker. */
export function firmScopeMigrations(
  modules: readonly ModuleDefinition<BaseRecord>[],
): Record<string, Migration> {
  const scoped = modules.filter((module) => module.firmScoped);
  return Object.fromEntries(
    scoped.map((module) => {
      const fields = module.uniqueWithinFirm;
      if (
        fields.some(
          (field) =>
            !Object.hasOwn(module.schema.shape, field) || !/^[a-z][a-z0-9_]*$/u.test(field),
        )
      )
        throw new Error(`Invalid uniqueWithinFirm field on module '${module.name}'.`);
      const table = physicalTable(module.table);
      const migration: Migration = {
        source: `${import.meta.url}#firmScope_${module.name}`,
        up: async (db) => {
          const tables = await db.introspection.getTables();
          const existing = tables
            .find((item) => item.name === table)
            ?.columns.some((item) => item.name === "firm_id");
          if (!existing) {
            const [count] = await db
              .selectFrom(table)
              .select(sql<number>`count(*)`.as("count"))
              .execute();
            if (Number(count?.count ?? 0) > 0)
              throw new Error(
                `Firm-scoped table '${module.table}' has existing records; assign them to firms before enabling firm scoping.`,
              );
          }
          await extendTable(db, module.table, [
            ["firm_id", "integer", (column) => column.notNull(), { index: true }],
          ]);
          for (const field of fields) {
            const generated = `${field}_firm_live`;
            const columns =
              (await db.introspection.getTables()).find((item) => item.name === table)?.columns ??
              [];
            if (!columns.some((item) => item.name === generated)) {
              await db.schema
                .alterTable(table)
                .addColumn(generated, "char(64)", (column) =>
                  column
                    .generatedAlwaysAs(
                      sql`IF(${sql.ref("deleted_at")} IS NULL, SHA2(CONCAT(${sql.ref("firm_id")}, ':', ${sql.ref(field)}), 256), NULL)`,
                    )
                    .stored(),
                )
                .execute();
            }
            await db.schema
              .createIndex(`uq_${field}_in_firm`)
              .ifNotExists()
              .on(table)
              .column(generated)
              .unique()
              .execute();
          }
        },
        down: async (db) => {
          for (const field of fields) {
            await db.schema.dropIndex(`uq_${field}_in_firm`).ifExists().on(table).execute();
            const columns =
              (await db.introspection.getTables()).find((item) => item.name === table)?.columns ??
              [];
            if (columns.some((item) => item.name === `${field}_firm_live`))
              await db.schema.alterTable(table).dropColumn(`${field}_firm_live`).execute();
          }
          await dropColumns(db, module.table, ["firm_id"]);
        },
      };
      return [`900_firm_scope_${module.name}`, migration];
    }),
  );
}

export const firmMigrations: Record<string, Migration> = {
  "030_cx_firms": firmMigration030,
  "031_cx_firm_memberships": firmMigration031,
  "032_cx_session_firm": firmMigration032,
  "033_cx_file_firm": firmMigration033,
};
