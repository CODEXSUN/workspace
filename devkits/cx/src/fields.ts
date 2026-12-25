import { camel, fail, pascal, title } from "./core/text.ts";
import type { Field } from "./core/types.ts";

/** --fields "name:text,…" → the contract rule, column, sample value, form field of each field. */

export function parseFields(input: string): Field[] {
  if (!input.trim()) fail("--fields must include at least one field.");
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < input.length; index += 1) {
    if (input[index] === "(") depth += 1;
    else if (input[index] === ")") depth -= 1;
    else if (input[index] === "," && depth === 0) {
      parts.push(input.slice(start, index));
      start = index + 1;
    }
    if (depth < 0) fail("--fields has an unmatched closing parenthesis.");
  }
  if (depth !== 0) fail("--fields has an unmatched opening parenthesis.");
  parts.push(input.slice(start));
  return parts.map((part) => {
    const match = /^([a-z][a-z0-9_]*)\s*:\s*(.+?)([?!]*)$/u.exec(part.trim());
    if (!match) fail(`Invalid field "${part}". Use name:text, phone:phone? or email:email!.`);
    const name = match[1] ?? "";
    const type = match[2] ?? "";
    const modifiers = match[3] ?? "";
    if (new Set(modifiers).size !== modifiers.length)
      fail(`Field ${name} repeats an optional or unique marker.`);
    const field: Field = {
      name,
      type:
        type === "yesno"
          ? "bool"
          : type.startsWith("select(")
            ? "select"
            : type.startsWith("ticks(")
              ? "ticks"
              : type.startsWith("ref(")
                ? "ref"
              : type.startsWith("lines(")
                ? "lines"
                : type,
      optional: modifiers.includes("?"),
      unique: modifiers.includes("!"),
    };
    const code = /^code\((.*)\)$/u.exec(type);
    if (/^(?:image|images|file)(?:\(|$)/u.test(type)) {
      const imageList = /^images(?:\(max=(\d+)\))?$/u.exec(type);
      if (type !== "image" && type !== "file" && !imageList)
        fail(`Invalid file option for field ${name}. Use images(max=10).`);
      if (field.optional || field.unique) fail(`File field ${name} cannot use ? or !.`);
      field.type = imageList ? "images" : type;
      if (imageList) {
        field.max = Number(imageList[1] ?? 10);
        if (!Number.isSafeInteger(field.max) || field.max < 1)
          fail(`Images field ${name} needs a positive max.`);
      }
    } else if (type.startsWith("decimal")) {
      const match = /^decimal\((\d+)\s*,\s*(\d+)\)$/u.exec(type);
      if (!match || field.unique)
        fail(`Invalid decimal field ${name}. Use decimal(10,7) with optional ?.`);
      field.type = "decimal";
      field.precision = Number(match[1]);
      field.scale = Number(match[2]);
      if (
        field.precision < 1 ||
        field.precision > 65 ||
        field.scale > Math.min(field.precision, 30)
      )
        fail(`Invalid precision or scale for decimal field ${name}.`);
    } else if (code) {
      const [prefix, ...settings] = (code[1] ?? "").split(",").map((value) => value.trim());
      if (!prefix || !/^[A-Z][A-Z0-9]{0,9}$/u.test(prefix))
        fail(`Invalid code prefix in field ${name}.`);
      field.type = "code";
      field.prefix = prefix;
      field.yearly = false;
      field.start = 1;
      field.unique = true;
      for (const setting of settings) {
        if (setting === "yearly") field.yearly = true;
        else if (/^start=\d+$/u.test(setting)) field.start = Number(setting.slice(6));
        else if (setting.startsWith("{") && !field.codePattern) field.codePattern = setting;
        else fail(`Invalid code option "${setting}" for field ${name}.`);
      }
      const startNumber = field.start ?? 1;
      if (!Number.isSafeInteger(startNumber) || startNumber < 1)
        fail(`Code field ${name} start must be a positive integer.`);
      if (field.codePattern) {
        const tokens = field.codePattern.match(/\{[^{}]*\}/gu) ?? [];
        const stripped = field.codePattern.replace(/\{[^{}]*\}/gu, "");
        if (
          stripped.includes("{") ||
          stripped.includes("}") ||
          tokens.some((token) => !["{prefix}", "{yy}", "{yyyy}", "{n}"].includes(token)) ||
          tokens.filter((token) => token === "{n}").length !== 1
        )
          fail(
            `Code pattern for ${name} must contain one {n} and only {prefix}, {yy}, or {yyyy} placeholders.`,
          );
        if (field.yearly && !tokens.some((token) => token === "{yy}" || token === "{yyyy}"))
          fail(`Yearly code pattern for ${name} must include {yy} or {yyyy}.`);
      }
    } else if (type.startsWith("ticks(")) {
      const match = /^ticks\(([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\)$/u.exec(type);
      if (!match) fail(`Ticks field ${name} needs one module slug, e.g. ticks(lab-tests).`);
      field.ref = match[1];
      if (field.optional || field.unique)
        fail(`Ticks field ${name} cannot use optional or unique markers.`);
    } else if (type.startsWith("ref(")) {
      const match = /^ref\(([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\)$/u.exec(type);
      if (!match) fail(`Reference field ${name} needs one module slug, e.g. ref(shops).`);
      if (!name.endsWith("_id")) fail(`Reference field ${name} must end in _id.`);
      field.ref = match[1];
      if (field.unique) fail(`Reference field ${name} cannot use !; use --unique for a composite index.`);
    } else if (type.startsWith("lines(")) {
      const match = /^lines\(([a-z][a-z0-9]*(?:-[a-z0-9]+)*)(.*)\)$/u.exec(type);
      if (!match) fail(`Lines field ${name} needs a module slug, e.g. lines(sample,min=1,max=10).`);
      field.sample = match[1];
      const seen = new Set<string>();
      for (const option of (match[2] ?? "")
        .split(",")
        .slice(1)
        .map((value) => value.trim())) {
        const setting = /^(min|max)=(\d+)$/u.exec(option);
        if (!setting || seen.has(setting[1]!))
          fail(`Invalid lines option "${option}" for field ${name}.`);
        seen.add(setting[1]!);
        const value = Number(setting[2]);
        if (!Number.isSafeInteger(value)) fail(`Invalid lines bound for field ${name}.`);
        if (setting[1] === "min") field.min = value;
        else field.max = value;
      }
      if ((match[2] ?? "") && !(match[2] ?? "").startsWith(","))
        fail(`Invalid lines options for field ${name}.`);
      if (field.min !== undefined && field.max !== undefined && field.min > field.max)
        fail(`Lines field ${name} min cannot exceed max.`);
      if (field.optional || field.unique)
        fail(`Lines field ${name} cannot use optional or unique markers.`);
    } else if (
      !/^(?:text|email|phone|tel|number|date|textarea|password|bool|yesno|select\([^)]*\))$/u.test(
        type,
      )
    )
      fail(
        `Invalid field "${part}". Use name:text, phone:phone? or code(CL,yearly,{prefix}{yy}-{n},start=1001).`,
      );
    if (field.type === "password" && field.unique)
      fail(
        `Field ${name}: password cannot be unique because passwords are stored as salted hashes.`,
      );
    if (field.unique && name.length > (field.type === "textarea" ? 48 : 61))
      fail(`Unique field ${name} is too long for a database index.`);
    if (field.type === "select") {
      field.options = (type.match(/^select\(([^)]*)\)$/u)?.[1] ?? "")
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
  if (field.type === "image" || field.type === "images" || field.type === "file")
    return `{ name: ${JSON.stringify(field.name)}, label: ${JSON.stringify(title(field.name))}, type: "${field.type}"${field.type === "images" ? `, max: ${field.max ?? 10}` : ""} },`;
  if (field.type === "bool")
    return `{ name: ${JSON.stringify(field.name)}, label: ${JSON.stringify(title(field.name))}, type: "switch" },`;
  if (field.type === "code")
    return `{ name: ${JSON.stringify(field.name)}, label: ${JSON.stringify(title(field.name))}, type: "input", required: false, readOnly: true, helper: "Assigned when saved" },`;
  if (field.type === "select") {
    const options = (field.options ?? [])
      .map((value) => `{ value: ${JSON.stringify(value)}, label: ${JSON.stringify(title(value))} }`)
      .join(", ");
    return `{ name: ${JSON.stringify(field.name)}, label: ${JSON.stringify(title(field.name))}, type: "select", required: ${!field.optional}, options: [${options}] },`;
  }
  const inputType =
    field.type === "phone" || field.type === "tel"
      ? "tel"
      : field.type === "decimal"
        ? "number"
        : field.type === "email" || field.type === "number" || field.type === "password"
          ? field.type
          : undefined;
  const type =
    field.type === "date" ? "calendar" : field.type === "textarea" ? "textarea" : "input";
  return `{ name: ${JSON.stringify(field.name)}, label: ${JSON.stringify(title(field.name))}, type: "${type}"${inputType ? `, inputType: "${inputType}"` : ""}, required: ${!field.optional && field.type !== "textarea"} },`;
}

/**
 * One field → its contract rule (field.*), its column (column.*), sample value and form start value.
 * Select fields get a const list in the contract (e.g. userRoleOptions), reused by the migration and the form.
 */
export function moduleField(field: Field, model: string) {
  const name = field.name;
  const label = title(name);
  const options = field.options ?? [];
  const optional = Boolean(field.optional);
  const unique = Boolean(field.unique);
  const wrap = (rule: string) => (optional ? `field.optional(${rule})` : rule);
  const list = `${camel(model)}${pascal(name)}Options`;
  const q = JSON.stringify;
  switch (field.type) {
    case "ref":
      return {
        zod: wrap(`field.reference(${q(label)})`),
        column: `column.reference(${q(name)}, ${optional})`,
        sample: () => '""',
        initial: '""',
      };
    case "image":
    case "images":
    case "file":
      return {
        zod:
          field.type === "images"
            ? `field.images({ max: ${field.max ?? 10} })`
            : `field.${field.type}()`,
        column: `column.${field.type}(${q(name)})`,
        sample: () => (field.type === "images" ? "[]" : "null"),
        initial: field.type === "images" ? "[]" : "null",
      };
    case "decimal":
      return {
        zod: wrap(`field.decimal(${field.precision}, ${field.scale})`),
        column: `column.decimal(${q(name)}, ${field.precision}, ${field.scale}, ${optional})`,
        sample: () => (optional ? "null" : "0"),
        initial: '""',
      };
    case "bool":
      return {
        zod: "field.boolean()",
        column: `column.boolean(${q(name)})`,
        sample: (i: number) => String(i % 2 === 1),
        initial: "false",
      };
    case "email":
      return {
        zod: wrap("field.email()"),
        column: `column.email(${q(name)}, ${optional}, ${unique})`,
        sample: (i: number) => `"sample${i}@example.test"`,
        initial: '""',
      };
    case "phone":
    case "tel":
      return {
        zod: wrap(`field.phone(${q(label)})`),
        column: `column.phone(${q(name)}, ${optional}, ${unique})`,
        sample: (i: number) => `"+91 98765 4321${i}"`,
        initial: '""',
      };
    case "number":
      return {
        zod: wrap("field.number()"),
        column: `column.number(${q(name)}, ${optional}, ${unique})`,
        sample: (i: number) => String(10 * i),
        initial: '""',
      };
    case "date":
      return {
        zod: wrap("field.date()"),
        column: `column.date(${q(name)}, ${optional}, ${unique})`,
        sample: (i: number) => `"2026-12-${String(i).padStart(2, "0")}"`,
        initial: '""',
      };
    case "password":
      // Write-only: stored as <name>_hash by the hashesPassword behaviour, never listed or returned. Blank on edit = keep.
      return {
        zod: optional ? `field.optional(field.password())` : "field.password()",
        column: `column.password(${q(name)}, ${optional})`,
        sample: (i: number) => `"sample-pass-${i}"`,
        initial: '""',
      };
    case "textarea":
      return {
        zod: optional ? "field.optional(field.longText())" : "field.longText()",
        column: `column.longText(${q(name)}, true, ${unique})`,
        sample: () => '""',
        initial: '""',
      };
    case "select":
      return {
        zod: wrap(`field.select(${list})`),
        column: `column.select(${q(name)}, ${list}, ${optional}, ${unique})`,
        options: { name: list, values: options },
        sample: (i: number) => q(options[(i - 1) % Math.max(options.length, 1)] ?? ""),
        initial: q(options[0] ?? ""),
      };
    default:
      if (field.type === "code")
        return {
          zod: "field.code()",
          column: `column.code(${q(name)}, ${optional})`,
          sample: () => '""',
          initial: '""',
        };
      return {
        zod: wrap(`field.text(${q(label)})`),
        column: `column.text(${q(name)}, 190, ${optional}, ${unique})`,
        sample: (i: number) =>
          name === "name"
            ? q(["Asha Kumar", "Ravi Shankar", "Meena Raj"][(i - 1) % 3])
            : `"${label} ${i}"`,
        initial: '""',
      };
  }
}
