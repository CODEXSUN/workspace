import type { ColumnDefinitionBuilder } from "kysely";

/** One column: [name, SQL type, optional builder, options]. Made by the `column` helpers below. */
export type ColumnSpec = [
  string,
  string,
  ((column: ColumnDefinitionBuilder) => ColumnDefinitionBuilder)?,
  {
    index?: boolean;
    /** Unique among non-deleted records; deleted rows release their values. */
    unique?: boolean;
    hash?: boolean;
    /** Parent table for an ordered line module. */
    parent?: string;
  }?,
];

const required = (column: ColumnDefinitionBuilder) => column.notNull();

/**
 * The column types every module uses, defined once so all tables look the same.
 * Pair each with the matching `field` rule in the contract (same name, same limits).
 *
 *   createTable(db, "texlabs_orders", [column.text("code"), column.date("ordered_on"), column.select("status", orderStatusOptions)])
 */
export const column = {
  /** Private file identifiers and ordered identifier lists. */
  image: (name: string): ColumnSpec => [name, "char(36)"],
  file: (name: string): ColumnSpec => [name, "char(36)"],
  images: (name: string): ColumnSpec => [name, "json"],
  /** Fixed precision decimal, with an optional SQL NULL. */
  decimal: (name: string, precision: number, scale: number, optional = false): ColumnSpec => {
    if (!Number.isInteger(precision) || !Number.isInteger(scale) || precision < 1 || precision > 65 || scale < 0 || scale > Math.min(precision, 30)) throw new Error("Invalid decimal precision or scale.");
    return [name, `decimal(${precision}, ${scale})`, optional ? undefined : required];
  },
  /** Short text, required (varchar 190). */
  text: (name: string, length = 190, optional = false, unique = false): ColumnSpec => [
    name,
    `varchar(${length})`,
    optional ? undefined : required,
    unique ? { unique: true } : undefined,
  ],
  /** Email, required. */
  email: (name = "email", optional = false, unique = false): ColumnSpec => [
    name,
    "varchar(190)",
    optional ? undefined : required,
    unique ? { unique: true } : undefined,
  ],
  /** Phone number, required. */
  phone: (name = "phone", optional = false, unique = false): ColumnSpec => [
    name,
    "varchar(32)",
    optional ? undefined : required,
    unique ? { unique: true } : undefined,
  ],
  /** Number with 2 decimals (money, quantity), default 0. */
  number: (name: string, optional = false, unique = false): ColumnSpec => [
    name,
    "decimal(15, 2)",
    optional ? undefined : (c) => c.notNull().defaultTo(0),
    unique ? { unique: true } : undefined,
  ],
  /** Date (YYYY-MM-DD), required. */
  date: (name: string, optional = false, unique = false): ColumnSpec => [
    name,
    "date",
    optional ? undefined : required,
    unique ? { unique: true } : undefined,
  ],
  /** UTC date and time, stored like the common audit timestamps. */
  timestamp: (name: string, optional = false): ColumnSpec => [
    name,
    "timestamp",
    optional ? undefined : required,
  ],
  /** Long text, optional. */
  longText: (name: string, _optional = true, unique = false): ColumnSpec => [
    name,
    "text",
    undefined,
    unique ? { unique: true, hash: true } : undefined,
  ],
  /** One of a fixed list; the first option is the default. */
  select: (
    name: string,
    options: readonly string[],
    optional = false,
    unique = false,
  ): ColumnSpec => [
    name,
    "varchar(32)",
    optional ? undefined : (c) => c.notNull().defaultTo(options[0] ?? ""),
    unique ? { unique: true } : undefined,
  ],
  /** Auto-generated code, unique among non-deleted rows and released after soft delete. */
  code: (name: string, optional = false): ColumnSpec => [
    name,
    "varchar(64)",
    optional ? undefined : required,
    { unique: true },
  ],
  /** Password: stored only as "<name>_hash" (see the hashesPassword behaviour). */
  password: (name = "password", optional = false): ColumnSpec => [
    `${name}_hash`,
    "varchar(255)",
    optional ? undefined : required,
  ],
  /** Yes/no, default no. */
  boolean: (name: string): ColumnSpec => [name, "boolean", (c) => c.notNull().defaultTo(false)],
  /** Link to another record by its public uuid (8). Indexed, so lookups and joins stay fast on big tables. */
  /** Optional unless the caller says otherwise: tconnect migrations 005 and 006 rely on that. */
  reference: (name: string, optional = true): ColumnSpec => [name, "char(8)", optional ? undefined : required, { index: true }],
  /** Internal parent link. Pass the table name when it differs from the usual plural. */
  parent: (name: string, table = name.endsWith("s") ? name : `${name}s`): ColumnSpec =>
    ["parent_id", "integer", required, { index: true, parent: table }],
};
