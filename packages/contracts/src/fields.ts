import { z } from "zod";

/** Private file rules. Permission lists grant access when any listed right is held. */
export type PrivateFileOptions = {
  maxBytes?: number;
  open?: string | string[];
  change?: string | string[];
};
export type PrivateFileRule = PrivateFileOptions & {
  kind: "image" | "images" | "file";
  max: number;
};
const fileId = z.string().uuid();
const fileRule = (
  kind: PrivateFileRule["kind"],
  options: PrivateFileOptions,
  max = 1,
): PrivateFileRule => {
  if (
    !Number.isSafeInteger(max) ||
    max < 1 ||
    (options.maxBytes !== undefined &&
      (!Number.isSafeInteger(options.maxBytes) || options.maxBytes < 1))
  )
    throw new Error("Invalid private file limit.");
  return { ...options, kind, max };
};

function fitsDecimal(value: string | number, precision: number, scale: number) {
  const match = /^[+-]?(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/iu.exec(String(value).trim());
  if (!match) return false;
  const whole = match[1] ?? "";
  const fraction = match[2] ?? "";
  const exponent = Number(match[3] ?? 0);
  const digits = whole + fraction;
  const first = digits.search(/[1-9]/u);
  const integerDigits = first < 0 ? 0 : Math.max(0, whole.length + exponent - first);
  return integerDigits <= precision - scale && Math.max(0, fraction.length - exponent) <= scale;
}

/**
 * The field rules every module uses, defined once so all forms and APIs check the same way.
 * Each pairs with the matching `column` helper in the migration (same name, same limits).
 *
 *   export const SampleSchema = defineSchema({ code: field.text("Code"), status: field.select(sampleStatusOptions) });
 */
export const field = {
  /** A number that fits a MariaDB DECIMAL column. */
  decimal: (precision: number, scale: number) => {
    if (
      !Number.isInteger(precision) ||
      !Number.isInteger(scale) ||
      precision < 1 ||
      precision > 65 ||
      scale < 0 ||
      scale > Math.min(precision, 30)
    )
      throw new Error("Invalid decimal precision or scale.");
    return z
      .union([z.number(), z.string().trim().min(1, "Required")])
      .refine(
        (value) => fitsDecimal(value, precision, scale),
        `Enter a number within decimal(${precision}, ${scale})`,
      )
      .transform(Number);
  },
  /** Optional private image, PDF or image, and ordered private images respectively. */
  image: (options: PrivateFileOptions = {}) =>
    fileId
      .nullable()
      .default(null)
      .meta({ privateFile: fileRule("image", options) }),
  file: (options: PrivateFileOptions = {}) =>
    fileId
      .nullable()
      .default(null)
      .meta({ privateFile: fileRule("file", options) }),
  images: (options: PrivateFileOptions & { max?: number } = {}) => {
    const rule = fileRule("images", options, options.max ?? 10);
    return z.array(fileId).max(rule.max).default([]).meta({ privateFile: rule });
  },
  /** Short text, required, up to 190 characters. */
  text: (label: string, max = 190) => z.string().trim().min(1, `${label} is required`).max(max),
  /** Email, required. */
  email: () => z.email("Enter a valid email").max(190),
  /** Phone number, required. */
  phone: (label = "Phone") => z.string().trim().min(1, `${label} is required`).max(32),
  /** Number (money, quantity); numeric form text is accepted and blanks are required. */
  number: (required = "Required") =>
    z
      .union([z.number(), z.string().trim().min(1, required).transform(Number)], {
        error: (issue) =>
          issue.input == null || (typeof issue.input === "string" && issue.input.trim() === "")
            ? required
            : "Enter a number",
      })
      .pipe(z.number({ error: "Enter a number" })),
  /** A real calendar date as YYYY-MM-DD. */
  date: () =>
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/u, "Use a real date")
      .refine((value) => {
        const parsed = new Date(`${value}T00:00:00.000Z`);
        return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
      }, "Use a real date"),
  /** UTC date and time stored as YYYY-MM-DD HH:mm:ss. */
  dateTime: () =>
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/u, "Use a UTC date and time")
      .refine((value) => {
        const parsed = new Date(`${value.replace(" ", "T")}Z`);
        return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 19).replace("T", " ") === value;
      }, "Use a real date and time"),
  /** Long text, optional. */
  longText: (max = 5000) => z.string().max(max).default(""),
  /** One of a fixed list (keep the list as a const in the contract and reuse it). */
  select: <const Options extends readonly [string, ...string[]]>(
    options: Options,
    message?: string,
  ) => z.enum(options, message === undefined ? undefined : { error: message }),
  /** Password: at least 8 characters; blank on edit keeps the old one. Never returned by the API. */
  password: () =>
    z
      .string()
      .max(190)
      .refine((value) => value === "" || value.length >= 8, "Use at least 8 characters")
      .default(""),
  /** Yes/no. MariaDB may return booleans as 0 or 1. */
  boolean: () =>
    z
      .union([z.boolean(), z.literal(0).transform(() => false), z.literal(1).transform(() => true)])
      .default(false),
  /** An ordered set of child rows. Existing rows carry their uuid; new rows omit it. */
  lines: <T extends z.ZodObject>(schema: T, options: { min?: number } = {}) => {
    const lineSchema = schema.extend({ uuid: z.string().length(8).optional() });
    const lines = z.array(lineSchema);
    return options.min === undefined
      ? lines
      : lines.min(options.min, `Add at least ${options.min} line${options.min === 1 ? "" : "s"}.`);
  },
  /** Link to another record by its public uuid. */
  reference: (label: string) => z.string().length(8, `Pick a ${label.toLowerCase()}`),
  /** Accept an omitted, blank or null value and store it as SQL NULL. */
  optional: <T extends z.ZodType>(schema: T) =>
    z.preprocess(
      (value) =>
        value == null || (typeof value === "string" && value.trim() === "") ? null : value,
      schema.nullable(),
    ),
  /** Filled by the framework's atomic sequence counter; clients may omit it on create. */
  code: () => z.string().max(64).default(""),
};

/** A const list → select options for a form: ["in_stock"] → [{ value: "in_stock", label: "In stock" }]. */
export const toOptions = (values: readonly string[]) =>
  values.map((value) => {
    const words = value.replaceAll("_", " ");
    return { value, label: words.charAt(0).toUpperCase() + words.slice(1) };
  });
