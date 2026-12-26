// @codexsun/framework: the server base for every codexsun app. This file is the only public entry.
export type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
export { autoCode, formatCode, keepShownCode, nextCode, peekCode } from "./behaviours/auto-code.ts";
// Behaviours: reusable one-line logic for modules.
export { hashesPassword } from "./behaviours/hashes-password.ts";
// Contracts (interfaces): what a repository, service, behaviour, activity log and module context must do.
export {
  type Actor,
  type IActivityLog,
  type IBehaviour,
  type IModuleContext,
  type IRepository,
  type IService,
  SYSTEM,
} from "./contracts/index.ts";
export { type ColumnSpec, column } from "./database/columns.ts";
export { type DatabaseCommandOptions, runDatabaseCommand } from "./database/commands.ts";
// Database: connection, migrations, tables with the common columns, 8-character public ids.
export {
  type AnyTables,
  createDatabase,
  type Database,
  ensureDatabase,
  type MigrationDb,
  pingDatabase,
  sql,
} from "./database/connection.ts";
export { addUniqueIndex, COMMON_COLUMNS, createTable, dropTable } from "./database/create-table.ts";
export { dropColumns, extendTable } from "./database/extend-table.ts";
export {
  acceptMigration,
  freshDatabase,
  type Migration,
  type MigrationState,
  type MigrationStep,
  migrationStatus,
  rollbackMigrations,
  runMigrations,
} from "./database/migrations.ts";
export { physicalTable, setTablePrefix, tablePrefix } from "./database/prefix.ts";
export { inTransaction } from "./database/transaction.ts";
export { uid } from "./database/uid.ts";
export {
  moveUniqueIndexesToLive,
  restoreUniqueIndexesForAllRows,
  uniqueLiveColumnName,
} from "./database/unique-live.ts";
export { type Env, EnvSchema, loadEnv } from "./env.ts";
export { cleanPrivateFiles, deleteFilesOf, lockFiles, setDeleteDate } from "./files/lifecycle.ts";
export { createPublicPhotoCopy, deletePublicPhotoCopy, openPublicPhotoCopy } from "./files/public-copy.ts";
export { registerFileMultipart } from "./files/routes.ts";
// HTTP: app, errors, health, the 7 module routes.
export { type CreateAppOptions, createApp } from "./http/app.ts";
export { actorOf, type CrudRoutesOptions, registerCrudRoutes } from "./http/crud-routes.ts";
export { HttpError, registerErrorHandler } from "./http/errors.ts";
export { registerHealth } from "./http/health.ts";
// Modules: one definition per module, the base repository and service.
export {
  type Desk,
  connectModuleReferences,
  defineModule,
  lookupReference,
  type ModuleReference,
  type ModuleDefinition,
  type ModuleLine,
  type ModuleOptions,
  type ModuleRoutes,
  type ReferenceDataSet,
} from "./module/define-module.ts";
export { Repository } from "./module/repository.ts";
export { isVersionConflict, Service, type ServiceDeps } from "./module/service.ts";
// Security and server start.
export { hashPassword, verifyPassword } from "./security/passwords.ts";
export { appRoot, type StartServerOptions, startServer } from "./server.ts";
