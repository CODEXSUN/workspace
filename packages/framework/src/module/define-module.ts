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
import { physicalTable } from "../database/prefix.ts";
import { registerFileModule } from "../files/registry.ts";
import { registerPrivateFiles } from "../files/routes.ts";
import { allFileRules, fileRules } from "../files/rules.ts";
import { actorOf, registerCrudRoutes } from "../http/crud-routes.ts";
import { HttpError } from "../http/errors.ts";
import { Repository } from "./repository.ts";
import { Service, type ServiceDeps } from "./service.ts";

export type Desk = "user" | "admin" | "sa";
export type DeletePolicy = "when-unused" | "suspend-only";
export type IncomingReference = { field: string; table: string; label: string };

export type ReferenceDataSet = {
  name: string;
  version: string;
  table: string;
  key: string;
  /** Optional child rows supplied in the named array on each parent row. */
  lines?: { table: string; field: "parent_id"; key: string };
  rows: Array<Record<string, unknown> & { managed?: boolean }>;
};

export type ModuleReference = {
  field: string;
  table: string;
  label: string;
  target: string;
  title: string;
  /** Ancestor labels, each joined through the named UUID reference field. */
  trail?: Array<{ field: string; table: string; target: string; title: string }>;
};

type ReferenceLookupScope = {
  firmId?: number;
  firmScopedTables?: ReadonlySet<string>;
};

/** Each lookup label reveals names from every module in its ancestry, so check each view right. */
export function referenceLookupPreHandlers(
  ctx: Pick<IModuleContext, "can" | "firmScopedTables">,
  reference: ModuleReference,
) {
  return [
    { target: reference.target, table: reference.table },
    ...(reference.trail ?? []).map(({ target, table }) => ({ target, table })),
  ].map(({ target, table }) =>
    ctx.can(permission(target, "view"), {
      firmScoped: ctx.firmScopedTables.has(table) || ctx.firmScopedTables.has(physicalTable(table)),
    }),
  );
}

/** Shared id hydration and server search for generated reference lookups. */
export async function lookupReference(
  db: Database,
  reference: ModuleReference,
  query: { search?: string; ids?: string },
  scope: ReferenceLookupScope = {},
): Promise<Array<{ value: string; label: string }>> {
  const scoped = (table: string) =>
    scope.firmScopedTables?.has(table) === true ||
    scope.firmScopedTables?.has(physicalTable(table)) === true;
  const applyFirmScope = <T extends { where: (...args: never[]) => T }>(
    queryRows: T,
    table: string,
  ) => {
    if (!scoped(table)) return queryRows;
    if (scope.firmId === undefined)
      throw new HttpError(403, "firm-required", "Choose an active firm before using this lookup.");
    return queryRows.where("firm_id" as never, "=" as never, scope.firmId as never);
  };
  const trail = reference.trail ?? [];
  async function withAncestry(rows: Array<Record<string, unknown>>) {
    if (!rows.length) return [];
    const labels = rows.map((row) => [String(row[reference.title] ?? "")]);
    let parentIds = trail.length ? rows.map((row) => String(row[trail[0]?.field] ?? "")) : [];
    for (const [index, item] of trail.entries()) {
      const nextField = trail[index + 1]?.field;
      const fields = ["uuid", item.title, ...(nextField ? [nextField] : [])];
      const uniqueParentIds = [...new Set(parentIds.filter(Boolean))];
      if (!uniqueParentIds.length) {
        labels.forEach((label) => {
          label.push("");
        });
        parentIds = [];
        continue;
      }
      let queryRows = db
        .selectFrom(physicalTable(item.table))
        .select(fields as never)
        .where("uuid", "in", uniqueParentIds);
      queryRows = applyFirmScope(queryRows, item.table);
      const found = (await queryRows.execute()) as unknown as Array<Record<string, unknown>>;
      const byUuid = new Map(found.map((row) => [String(row.uuid), row]));
      const nextParentIds: string[] = [];
      rows.forEach((_row, rowIndex) => {
        const parentId = parentIds[rowIndex] ?? "";
        const parent = byUuid.get(parentId);
        labels[rowIndex]?.push(String(parent?.[item.title] ?? ""));
        nextParentIds.push(nextField ? String(parent?.[nextField] ?? "") : "");
      });
      parentIds = nextParentIds;
    }
    return rows.map((row, index) => ({
      value: String(row.uuid),
      label: (labels[index] ?? []).filter(Boolean).join(" / "),
    }));
  }
  const targetFields = ["uuid", reference.title, ...(trail[0] ? [trail[0].field] : [])];
  if (query.ids !== undefined) {
    const requested = query.ids.split(",").filter(Boolean);
    const ids = [...new Set(requested)];
    if (requested.length > 200 || ids.some((id) => !/^[a-z0-9]{8}$/iu.test(id)))
      throw new HttpError(
        422,
        "invalid",
        "Reference ids must be at most 200 public ids of 8 letters or digits.",
      );
    if (!ids.length) return [];
    let rowsQuery = db
      .selectFrom(physicalTable(reference.table))
      .select(targetFields as never)
      .where("uuid", "in", ids);
    rowsQuery = applyFirmScope(rowsQuery, reference.table);
    const rows = (await rowsQuery.orderBy(reference.title).execute()) as unknown as Array<
      Record<string, unknown>
    >;
    return withAncestry(rows);
  }
  const search = query.search?.trim() ?? "";
  if (search.length > 200)
    throw new HttpError(422, "invalid", "Reference search is limited to 200 characters.");
  let rows = db
    .selectFrom(physicalTable(reference.table))
    .select(targetFields as never)
    .where("deleted_at", "is", null)
    .where("is_active", "=", true);
  rows = applyFirmScope(rows, reference.table);
  if (search) rows = rows.where(reference.title, "like", `%${search.replace(/[\\%_]/gu, "\\$&")}%`);
  const found = (await rows.orderBy(reference.title).limit(50).execute()) as unknown as Array<
    Record<string, unknown>
  >;
  return withAncestry(found);
}

/** A child module mounted under one field of its parent record. */
export type ModuleLine = {
  field: string;
  module: ModuleDefinition<BaseRecord>;
  lines?: ModuleLine[];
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
  /** Isolate this module's records to the firm selected in the server session. */
  firmScoped?: boolean;
  /** Protect internal row id 1 from all standard service mutations. */
  reservedDefault?: boolean;
  /** Explicit delete behavior. Omitted modules keep their current soft-delete behavior. */
  delete?: DeletePolicy;
  /** Register the standard CSV export route and permission for this module. */
  exportEnabled?: boolean;
  /** Optional fields unique within a firm; soft-deleted rows release their value. */
  uniqueWithinFirm?: string[];
  /** References validated against their target tables by the shared service. */
  references?: ModuleReference[];
  /** Child record modules saved with this parent in one transaction. */
  lines?: ModuleLine[];
  /** Parent module name for a module used only as a child row. */
  lineOf?: string;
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
  schema: z.ZodObject;
  behaviours: IBehaviour[];
  searchable: string[];
  firmScoped: boolean;
  exportEnabled: boolean;
  uniqueWithinFirm: string[];
  deletePolicy?: DeletePolicy;
  lines: ModuleLine[];
  lineOf?: string;
  /** Adds the 7 routes (each behind its permission) and the permissions to the catalogue. */
  register(app: FastifyInstance, ctx: IModuleContext): void;
  /** A service on any database (used by register and by seeds). */
  createService(
    db: MigrationDb,
    activity?: IActivityLog,
    lines?: ModuleLine[],
    firmScopedTables?: ReadonlySet<string>,
  ): Service<T>;
  incomingReferences: IncomingReference[];
  incomingReferencesProven: boolean;
  references: ModuleReference[];
  /** Saves sample rows through the service (same rules, e.g. hashing). Rows that clash are skipped. */
  seed(db: MigrationDb, rows: Array<Record<string, unknown>>, firmId?: number): Promise<void>;
};

function validateLineTree(parentName: string, parentSchema: z.ZodObject, lines: ModuleLine[]) {
  for (const line of lines) {
    if (line.module.lineOf !== parentName)
      throw new Error(`Line module '${line.module.name}' must set lineOf to '${parentName}'.`);
    if (!Object.hasOwn(parentSchema.shape, line.field))
      throw new Error(`Line field '${line.field}' is missing from module '${parentName}' schema.`);
    validateLineTree(line.module.name, line.module.schema, line.lines ?? []);
  }
}

/**
 * One place that says what a module is (like a Laravel service provider):
 *
 *   export const usersModule = defineModule<User>({ name: "users", table: "cx_users", label: "User", desk: "admin",
 *     schema: UserSchema, searchable: ["name", "email"], behaviours: [hashesPassword("password")] });
 */
export function defineModule<T extends BaseRecord>(options: ModuleOptions<T>): ModuleDefinition<T> {
  validateLineTree(options.name, options.schema, options.lines ?? []);
  const desk = options.desk ?? "user";
  const ServiceClass = options.service ?? Service<T>;
  const RepositoryClass = options.repository ?? Repository<T>;
  const firmScoped = options.firmScoped ?? false;
  const exportEnabled = options.exportEnabled ?? false;
  // Modules without firms keep their export right: apps may guard an own export route with it.
  const keepExportRight = exportEnabled || !firmScoped;
  const uniqueWithinFirm = options.uniqueWithinFirm ?? [];
  if (uniqueWithinFirm.some((field) => !Object.hasOwn(options.schema.shape, field)))
    throw new Error(`Firm unique fields for '${options.name}' must exist in its schema.`);

  const createService = (
    db: MigrationDb,
    activity?: IActivityLog,
    lines = options.lines ?? [],
    firmScopedTables?: ReadonlySet<string>,
  ) => {
    const repo = new RepositoryClass(db, options.table, options.searchable ?? []);
    repo.jsonFields = new Set(
      [...fileRules(options.schema)]
        .filter(([, rule]) => rule.kind === "images")
        .map(([key]) => key),
    );
    return new ServiceClass({
      db: db as Database,
      repo,
      moduleName: options.name,
      schema: options.schema,
      label: options.label,
      behaviours: options.behaviours ?? [],
      activity,
      lines,
      lineOf: options.lineOf,
      references: options.references,
      incomingReferences: definition.incomingReferences,
      deletePolicy: options.delete,
      incomingReferencesProven: definition.incomingReferencesProven,
      firmScoped,
      reservedDefault: options.reservedDefault ?? false,
      firmScopedTables,
    });
  };

  const definition: ModuleDefinition<T> = {
    name: options.name,
    table: options.table,
    label: options.label,
    desk,
    schema: options.schema,
    behaviours: options.behaviours ?? [],
    searchable: options.searchable ?? [],
    firmScoped,
    exportEnabled,
    uniqueWithinFirm,
    ...(options.delete ? { deletePolicy: options.delete } : {}),
    lines: options.lines ?? [],
    ...(options.lineOf ? { lineOf: options.lineOf } : {}),
    permissions: options.lineOf
      ? []
      : modulePermissions(options.name).filter(
          (key) => keepExportRight || !key.endsWith(".export"),
        ),
    defaults: options.defaults ?? {},
    referenceData: options.referenceData ?? [],
    incomingReferences: [],
    incomingReferencesProven: false,
    references: options.references ?? [],

    register(app, ctx) {
      if (options.lineOf) return;
      const moduleRights = modulePermissions(options.name).filter(
        (key) => keepExportRight || !key.endsWith(".export"),
      );
      ctx.addPermissions(moduleRights);
      for (const [role, actions] of Object.entries(options.defaults ?? {})) {
        ctx.addRoleDefaults(
          {
            [role]:
              actions === "*"
                ? moduleRights
                : actions.map((action) =>
                    action.includes(".") ? action : `${options.name}.${action}`,
                  ),
          },
          moduleRights,
        );
      }
      const path = `/api/${options.name}`;
      const service = createService(ctx.db, ctx.activity, undefined, ctx.firmScopedTables);
      if (firmScoped && (options.routes || options.repository))
        throw new Error(
          `Firm-scoped module '${options.name}' cannot register custom routes or repositories.`,
        );
      const privateFiles = allFileRules(options.schema, options.lines ?? []);
      if (privateFiles.size) {
        registerFileModule(ctx.db, {
          name: options.name,
          table: options.table,
          schema: options.schema,
          lines: options.lines ?? [],
        });
        const right = `${options.name}.files`;
        ctx.addPermissions([right]);
        const configured = options.defaults?.admin;
        if (configured !== undefined)
          ctx.addRoleDefaults(
            {
              admin:
                configured === "*" || configured.includes("files") || configured.includes(right)
                  ? [right]
                  : [],
            },
            [right],
          );
        registerPrivateFiles(app, {
          module: options.name,
          table: options.table,
          rules: privateFiles,
          service,
          ctx,
          firmScoped,
        });
      }
      registerCrudRoutes(app, {
        path,
        tag: options.name,
        service: service as never,
        schema: options.schema,
        exportEnabled,
        suspendEnabled: options.delete !== undefined,
        can: (action) => ctx.can(permission(options.name, action), { firmScoped }),
      });
      for (const reference of options.references ?? []) {
        app.get(
          `${path}/lookup/${reference.field}`,
          {
            preHandler: referenceLookupPreHandlers(ctx, reference),
          },
          async (request) =>
            lookupReference(ctx.db, reference, request.query as { search?: string; ids?: string }, {
              firmId: actorOf(request).firmId,
              firmScopedTables: ctx.firmScopedTables,
            }),
        );
      }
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
          return ctx.can(full, { firmScoped });
        },
        actor: actorOf,
      });
    },

    createService,

    async seed(db, rows, firmId) {
      if (firmScoped && !firmId)
        throw new Error(`Firm-scoped module '${options.name}' needs a firm id to seed.`);
      const service = createService(db);
      for (const row of rows) {
        try {
          await service.create(row, { ...SYSTEM, ...(firmId ? { firmId } : {}) });
        } catch (error) {
          if ((error as { statusCode?: number }).statusCode !== 409) throw error;
        }
      }
    },
  };
  return definition;
}

/** Wire inbound references once the app's complete module list has loaded. */
export function connectModuleReferences(modules: ModuleDefinition<BaseRecord>[]) {
  const allModules: ModuleDefinition<BaseRecord>[] = [];
  const visited = new Set<ModuleDefinition<BaseRecord>>();
  const connect = (source: ModuleDefinition<BaseRecord>) => {
    if (visited.has(source)) return;
    visited.add(source);
    allModules.push(source);
    for (const line of source.lines) connect(line.module as ModuleDefinition<BaseRecord>);
  };
  for (const module of modules) connect(module);

  const byName = new Map(allModules.map((module) => [module.name, module]));
  const usersByTable = new Map<string, IncomingReference[]>();
  const provenByTable = new Map<string, boolean>();
  for (const source of allModules) {
    for (const reference of source.references) {
      const targetTable = physicalTable(reference.table);
      if (reference.field.includes(".")) {
        provenByTable.set(targetTable, false);
        continue;
      }
      const target = byName.get(reference.target);
      if (!target) {
        provenByTable.set(targetTable, false);
        continue;
      }
      const resolvedTable = physicalTable(target.table);
      if (resolvedTable !== targetTable) {
        provenByTable.set(targetTable, false);
        provenByTable.set(resolvedTable, false);
      }
      const users = usersByTable.get(targetTable) ?? [];
      users.push({
        field: reference.field,
        table: physicalTable(source.table),
        label: source.label,
      });
      usersByTable.set(targetTable, users);
      if (!provenByTable.has(targetTable)) provenByTable.set(targetTable, true);
    }
  }
  for (const module of allModules) {
    const table = physicalTable(module.table);
    module.incomingReferences = usersByTable.get(table) ?? [];
    module.incomingReferencesProven = provenByTable.get(table) !== false;
  }
  return usersByTable;
}
