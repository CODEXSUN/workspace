import type { ColumnDefinitionBuilder } from "kysely";

/** One column: [name, SQL type, optional builder, options]. Made by the `column` helpers below. */
export type ColumnSpec = [
  string,
  string,
  ((column: ColumnDefinitionBuilder) => ColumnDefinitionBuilder)?,
  { index?: boolean }?,
];

const required = (column: ColumnDefinitionBuilder) => column.notNull();

/**
 * The column types every module uses, defined once so all tables look the same.
 * Pair each with the matching `field` rule in the contract (same name, same limits).
 *
 *   createTable(db, "texlabs_orders", [column.text("code"), column.date("ordered_on"), column.select("status", orderStatusOptions)])
 */
export const column = {
  /** Short text, required (varchar 190). */
  text: (name: string, length = 190): ColumnSpec => [name, `varchar(${length})`, required],
  /** Email, required. */
  email: (name = "email"): ColumnSpec => [name, "varchar(190)", required],
  /** Phone number, required. */
  phone: (name = "phone"): ColumnSpec => [name, "varchar(32)", required],
  /** Number with 2 decimals (money, quantity), default 0. */
  number: (name: string): ColumnSpec => [name, "decimal(15, 2)", (c) => c.notNull().defaultTo(0)],
  /** Date (YYYY-MM-DD), required. */
  date: (name: string): ColumnSpec => [name, "date", required],
  /** Long text, optional. */
  longText: (name: string): ColumnSpec => [name, "text"],
  /** One of a fixed list; the first option is the default. */
  select: (name: string, options: readonly string[]): ColumnSpec => [
    name,
    "varchar(32)",
    (c) => c.notNull().defaultTo(options[0] ?? ""),
  ],
  /** Password: stored only as "<name>_hash" (see the hashesPassword behaviour). */
  password: (name = "password"): ColumnSpec => [`${name}_hash`, "varchar(255)", required],
  /** Yes/no, default no. */
  boolean: (name: string): ColumnSpec => [name, "boolean", (c) => c.notNull().defaultTo(false)],
  /** Link to another record by its public uuid (8). Indexed, so lookups and joins stay fast on big tables. */
  reference: (name: string): ColumnSpec => [name, "char(8)", undefined, { index: true }],
};
