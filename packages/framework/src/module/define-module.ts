import { type BaseRecord, modulePermissions, permission } from "@codexsun/contracts";
import type { FastifyInstance } from "fastify";
import type { z } from "zod";
import {
  type IActivityLog,
  type IBehaviour,
  type IModuleContext,
  SYSTEM,
} from "../contracts/index.ts";
import type { Database, MigrationDb } from "../database/connection.ts";
import { registerCrudRoutes } from "../http/crud-routes.ts";
import { Repository } from "./repository.ts";
import { Service, type ServiceDeps } from "./service.ts";

export type Desk = "user" | "admin" | "sa";

export type ModuleOptions<T extends BaseRecord> = {
  /** Module name = API path and permission prefix, e.g. "users" → /api/users, users.view … */
  name: string;
  /** Table, e.g. "texlabs_samples" or an existing one such as "cx_users". */
  table: string;
  /** Singular label for messages ("User not found."). */
  label: string;
  /** Desk whose menu shows it (default "user"). */
  desk?: Desk;
  /** The module's schema from shared/<module>.contract.ts. */
  schema: z.ZodObject;
  /** Columns the list search looks in. */
  searchable?: string[];
  /** Your service class (only if the module has its own rules). */
  service?: new (
    deps: ServiceDeps<T>,
  ) => Service<T>;
  /** One-line reusable logic, e.g. [hashesPassword("password")]. */
  behaviours?: IBehaviour[];
};

export type ModuleDefinition<T extends BaseRecord> = Required<
  Pick<ModuleOptions<T>, "name" | "table" | "label" | "desk">
> & {
  /** <name>.view … <name>.export */
  permissions: string[];
  /** Adds the 7 routes (each behind its permission) and the permissions to the catalogue. */
  register(app: FastifyInstance, ctx: IModuleContext): void;
  /** A service on any database (used by register and by seeds). */
  createService(db: MigrationDb, activity?: IActivityLog): Service<T>;
  /** Saves sample rows through the service (same rules, e.g. hashing). Rows that clash are skipped. */
  seed(db: MigrationDb, rows: Array<Record<string, unknown>>): Promise<void>;
};

/**
 * One place that says what a module is (like a Laravel service provider):
 *
 *   export const usersModule = defineModule<User>({ name: "users", table: "cx_users", label: "User", desk: "admin",
 *     schema: UserSchema, searchable: ["name", "email"], behaviours: [hashesPassword("password")] });
 */
export function defineModule<T extends BaseRecord>(options: ModuleOptions<T>): ModuleDefinition<T> {
  const desk = options.desk ?? "user";
  const ServiceClass = options.service ?? Service<T>;

  const createService = (db: MigrationDb, activity?: IActivityLog) =>
    new ServiceClass({
      db: db as Database,
      repo: new Repository<T>(db, options.table, options.searchable ?? []),
      schema: options.schema,
      label: options.label,
      behaviours: options.behaviours ?? [],
      activity,
    });

  return {
    name: options.name,
    table: options.table,
    label: options.label,
    desk,
    permissions: modulePermissions(options.name),

    register(app, ctx) {
      ctx.addPermissions(modulePermissions(options.name));
      registerCrudRoutes(app, {
        path: `/api/${options.name}`,
        tag: options.name,
        service: createService(ctx.db, ctx.activity) as never,
        schema: options.schema,
        can: (action) => ctx.can(permission(options.name, action)),
      });
    },

    createService,

    async seed(db, rows) {
      const service = createService(db);
      for (const row of rows) {
        try {
          await service.create(row, SYSTEM);
        } catch (error) {
          if ((error as { statusCode?: number }).statusCode !== 409) throw error;
        }
      }
    },
  };
}
