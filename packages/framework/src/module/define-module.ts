import { type BaseRecord, modulePermissions, permission } from "@codexsun/contracts";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { z } from "zod";
import {
  type Actor,
  type IActivityLog,
  type IBehaviour,
  type IModuleContext,
  SYSTEM,
} from "../contracts/index.ts";
import type { Database, MigrationDb } from "../database/connection.ts";
import { actorOf, registerCrudRoutes } from "../http/crud-routes.ts";
import { Repository } from "./repository.ts";
import { Service, type ServiceDeps } from "./service.ts";

export type Desk = "user" | "admin" | "sa";

export type ReferenceDataSet = {
  name: string;
  version: string;
  table: string;
  key: string;
  rows: Array<Record<string, unknown> & { managed?: boolean }>;
};

/** What a module's own extra routes get (see ModuleOptions.routes). */
export type ModuleRoutes<T extends BaseRecord> = {
  app: FastifyInstance;
  /** Base path, e.g. "/api/users". Add your routes under it: `${path}/:uuid/teams`. */
  path: string;
  /** OpenAPI tag of the module. */
  tag: string;
  /** The module's service (all its rules and history). */
  service: Service<T>;
  /** The module's repository (its own class when it has one), for its own queries. */
  repo: Repository<T>;
  db: Database;
  /**
   * Permission check for a preHandler. "view" → "users.view"; a full key such as "users.assign-team" is a new
   * permission: it is added to the catalogue (admins get it; users only when granted).
   */
  can(permission: string): (request: FastifyRequest) => Promise<void>;
  /** Who is calling (after can). */
  actor(request: FastifyRequest): Actor;
};

export type ModuleOptions<T extends BaseRecord> = {
  /** Module name = API path and permission prefix, e.g. "users" → /api/users, users.view … */
  name: string;
  /** Table, e.g. "texlabs_orders" or an existing one such as "cx_users". */
  table: string;
  /** Singular label for messages ("User not found."). */
  label: string;
  /** Desk whose menu shows it (default "user"). */
  desk?: Desk;
  /** Initial grants per role. Omitted means platform defaults; "*" grants every module right. */
  defaults?: Record<string, "*" | string[]>;
  /** Versioned production reference rows, upserted by their stable key during platform registration. */
  referenceData?: ReferenceDataSet[];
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
  /** Your repository class, for your own queries (extends Repository; use this.db for any SQL). */
  repository?: new (
    db: MigrationDb,
    table: string,
    searchable: string[],
  ) => Repository<T>;
  /**
   * Extra routes beyond the standard 7 (only when the module needs them), e.g. a user's teams.
   * Made by `cx make module … --routes` in <module>.routes.ts.
   */
  routes?: (routes: ModuleRoutes<T>) => void;
};

export type ModuleDefinition<T extends BaseRecord> = Required<
  Pick<ModuleOptions<T>, "name" | "table" | "label" | "desk">
> & {
  /** <name>.view … <name>.export */
  permissions: string[];
  defaults: Record<string, "*" | string[]>;
  referenceData: ReferenceDataSet[];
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
  const RepositoryClass = options.repository ?? Repository<T>;

  const createService = (db: MigrationDb, activity?: IActivityLog) =>
    new ServiceClass({
      db: db as Database,
      repo: new RepositoryClass(db, options.table, options.searchable ?? []),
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
    defaults: options.defaults ?? {},
    referenceData: options.referenceData ?? [],

    register(app, ctx) {
      ctx.addPermissions(modulePermissions(options.name));
      const moduleRights = modulePermissions(options.name);
      for (const [role, actions] of Object.entries(options.defaults ?? {})) {
        ctx.addRoleDefaults({
          [role]: actions === "*"
            ? moduleRights
            : actions.map((action) => action.includes(".") ? action : `${options.name}.${action}`),
        }, moduleRights);
      }
      const path = `/api/${options.name}`;
      const service = createService(ctx.db, ctx.activity);
      registerCrudRoutes(app, {
        path,
        tag: options.name,
        service: service as never,
        schema: options.schema,
        can: (action) => ctx.can(permission(options.name, action)),
      });
      options.routes?.({
        app,
        path,
        tag: options.name,
        service,
        repo: new RepositoryClass(ctx.db, options.table, options.searchable ?? []),
        db: ctx.db,
        can(key) {
          const full = key.includes(".") ? key : `${options.name}.${key}`;
          ctx.addPermissions([full]);
          return ctx.can(full);
        },
        actor: actorOf,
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
