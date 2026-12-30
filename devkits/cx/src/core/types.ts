/** The shapes cx works with: fields, desks, modules (entities) and an app's cx.app.json. */

export const MODULE_STUBS = [
  ["contract", "shared/<m>/<m>.contract.ts"],
  ["module", "api/src/modules/<m>/<m>.module.ts"],
  ["service", "api/src/modules/<m>/<m>.service.ts"],
  ["migration", "api/src/modules/<m>/<m>.migration.ts"],
  ["seed", "api/src/modules/<m>/<m>.seed.ts"],
  ["test", "api/src/modules/<m>/<m>.test.ts"],
  ["web-api", "web/src/modules/<m>/api.ts"],
  ["list-page", "web/src/modules/<m>/list.page.tsx"],
  ["form-page", "web/src/modules/<m>/form.page.tsx"],
] as const;

export type Field = {
  name: string;
  type: string;
  options?: string[];
  optional?: boolean;
  unique?: boolean;
  prefix?: string;
  yearly?: boolean;
  codePattern?: string;
  start?: number;
  ref?: string;
  sample?: string;
  min?: number;
  max?: number;
  precision?: number;
  scale?: number;
};

export type DeskKey = "user" | "admin" | "sa";
export type FormTab = { id: string; label: string; fields: string[] };

export type EntityConfig = {
  slug: string;
  /** Optional grouped module path beneath api/web/shared module roots (e.g. common/location). */
  group?: string;
  reservedDefault?: boolean;
  /** Module owns a production reference data file named <slug>.reference.ts. */
  referenceData?: boolean;
  label: string;
  singular: string;
  fields: Field[];
  kind?: "page" | "module";
  lineOf?: string;
  formTabs?: FormTab[];
  formColumns?: 1 | 2;
  /** Existing table to use instead of <app>_<module> (e.g. cx_users). No migration is made for it. */
  table?: string;
  /** Which desk menu shows it (default user). Who may use it is set by permissions (<module>.view …). */
  desk?: DeskKey;
  /** Has its own <module>.routes.ts with extra routes (cx make module … --routes). Kept on regenerate. */
  routes?: boolean;
  /** Has its own <module>.repository.ts with its own queries (--repository). Kept on regenerate. */
  repository?: boolean;
  /** Fixed migration number (101, 102 …), given once when the module is made and never reused or changed. */
  order?: number;
  /** Later migrations of this module, in order (cx make migration): "002_add_gst_no". */
  migrations?: string[];
};

export const DESKS: DeskKey[] = ["user", "admin", "sa"];

/** cx.app.json. prefix = DB_PREFIX of the app ("tl_" or "" for plain table names). */
export type AppConfig = {
  name: string;
  port: number;
  prefix?: string;
  /** Tables intentionally created outside the migration list and allowed by `cx db:compare`. */
  allowedTables?: string[];
  entities: EntityConfig[];
};
