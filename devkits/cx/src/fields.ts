import { camel, fail, pascal, title } from "./core/text.ts";
import type { Field } from "./core/types.ts";

/** --fields "name:text,…" → the contract rule, column, sample value, form field of each field. */

export function parseFields(input: string): Field[] {
  if (!input.trim()) fail("--fields must include at least one field.");
  return input.split(",").map((part) => {
    const match =
      /^([a-z][a-z0-9_]*)\s*:\s*(text|email|phone|tel|number|date|textarea|password|select\(([^)]*)\))$/u.exec(
        part.trim(),
      );
    if (!match) fail(`Invalid field "${part}". Use name:text or status:select(active|draft).`);
    const field: Field = {
      name: match[1],
      type: match[2].startsWith("select(") ? "select" : match[2],
    };
    if (field.type === "select") {
      field.options = (match[3] ?? "")
        .split("|")
        .map((option) => option.trim())
        .filter(Boolean);
      if (!field.options.length) fail(`Select field ${field.name} needs options.`);
    }
    return field;
  });
}

export function fieldValue(field: Field, row: number) {
  const sample: Record<string, string> = {
    name: ["Avery Chen", "Morgan Patel", "Jordan Lee"][row],
    email: ["avery@example.test", "morgan@example.test", "jordan@example.test"][row],
    phone: ["+1 555 0101", "+1 555 0102", "+1 555 0103"][row],
  };
  return field.type === "select"
    ? (field.options?.[row % (field.options?.length ?? 1)] ?? "")
    : (sample[field.name] ?? `${title(field.name)} ${row + 1}`);
}

export function fieldConfig(field: Field) {
  if (field.type === "select") {
    const options = (field.options ?? [])
      .map((value) => `{ value: ${JSON.stringify(value)}, label: ${JSON.stringify(title(value))} }`)
      .join(", ");
    return `{ name: ${JSON.stringify(field.name)}, label: ${JSON.stringify(title(field.name))}, type: "select", required: true, options: [${options}] },`;
  }
  const inputType =
    field.type === "phone" || field.type === "tel"
      ? "tel"
      : field.type === "email" || field.type === "number" || field.type === "password"
        ? field.type
        : undefined;
  const type =
    field.type === "date" ? "calendar" : field.type === "textarea" ? "textarea" : "input";
  return `{ name: ${JSON.stringify(field.name)}, label: ${JSON.stringify(title(field.name))}, type: "${type}"${inputType ? `, inputType: "${inputType}"` : ""}, required: true },`;
}

/**
 * One field → its contract rule (field.*), its column (column.*), sample value and form start value.
 * Select fields get a const list in the contract (e.g. userRoleOptions), reused by the migration and the form.
 */
export function moduleField(field: Field, model: string) {
  const name = field.name;
  const label = title(name);
  const options = field.options ?? [];
  const list = `${camel(model)}${pascal(name)}Options`;
  const q = JSON.stringify;
  switch (field.type) {
    case "email":
      return {
        zod: "field.email()",
        column: `column.email(${q(name)})`,
        sample: (i: number) => `"sample${i}@example.test"`,
        initial: '""',
      };
    case "phone":
    case "tel":
      return {
        zod: `field.phone(${q(label)})`,
        column: `column.phone(${q(name)})`,
        sample: (i: number) => `"+91 98765 4321${i}"`,
        initial: '""',
      };
    case "number":
      return {
        zod: "field.number()",
        column: `column.number(${q(name)})`,
        sample: (i: number) => String(10 * i),
        initial: '""',
      };
    case "date":
      return {
        zod: "field.date()",
        column: `column.date(${q(name)})`,
        sample: (i: number) => `"2026-12-${String(i).padStart(2, "0")}"`,
        initial: '""',
      };
    case "password":
      // Write-only: stored as <name>_hash by the hashesPassword behaviour, never listed or returned. Blank on edit = keep.
      return {
        zod: "field.password()",
        column: `column.password(${q(name)})`,
        sample: (i: number) => `"sample-pass-${i}"`,
        initial: '""',
      };
    case "textarea":
      return {
        zod: "field.longText()",
        column: `column.longText(${q(name)})`,
        sample: () => '""',
        initial: '""',
      };
    case "select":
      return {
        zod: `field.select(${list})`,
        column: `column.select(${q(name)}, ${list})`,
        options: { name: list, values: options },
        sample: (i: number) => q(options[(i - 1) % Math.max(options.length, 1)] ?? ""),
        initial: q(options[0] ?? ""),
      };
    default:
      return {
        zod: `field.text(${q(label)})`,
        column: `column.text(${q(name)})`,
        sample: (i: number) =>
          name === "name"
            ? q(["Asha Kumar", "Ravi Shankar", "Meena Raj"][(i - 1) % 3])
            : `"${label} ${i}"`,
        initial: '""',
      };
  }
}
