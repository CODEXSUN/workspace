/**
 * Table prefix of this app (DB_PREFIX in .env): "tl_" for texlabs, "tc_" for tconnect, or empty for plain names.
 * Code always uses the plain (logical) name — "orders" — and the prefix is added here, at runtime, so it can be
 * changed later (`pnpm cx db:prefix <app> <new>`) without touching code. Platform tables (cx_…) never get a prefix.
 * It keeps apps apart when several share one database in a multi-tenant stack.
 */

let prefix = "";

/** Two or three letters and "_", or empty. "cx_" belongs to the platform. */
export const PREFIX_RULE = /^([a-z]{2,3}_)?$/u;

export function setTablePrefix(value: string): void {
  if (!PREFIX_RULE.test(value) || value === "cx_")
    throw new Error(
      `DB_PREFIX "${value}" must be 2–3 letters and "_" (e.g. tl_), not cx_, or empty.`,
    );
  prefix = value;
}

export function tablePrefix(): string {
  return prefix;
}

/** Logical → real table name: "orders" → "tl_orders". Platform tables (cx_…) stay as they are. */
export function physicalTable(name: string): string {
  return name.startsWith("cx_") || !prefix ? name : `${prefix}${name}`;
}
