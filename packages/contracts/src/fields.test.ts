import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { allowed } from "./auth.ts";
import { field, toOptions } from "./fields.ts";
import { modulePermissions } from "./permissions.ts";
import { defineSchema } from "./record.ts";

test("field rules check like the standard says", () => {
  assert.equal(field.text("Code").safeParse("  ").success, false);
  assert.equal(field.text("Code").safeParse("A1").success, true);
  assert.equal(field.email().safeParse("not-an-email").success, false);
  assert.equal(field.date().safeParse("2026-12-23").success, true);
  assert.equal(field.date().safeParse("23/12/2026").success, false);
  const impossibleDate = field.date().safeParse("2027-02-30");
  assert.equal(impossibleDate.success, false);
  if (!impossibleDate.success)
    assert.equal(impossibleDate.error.issues[0]?.message, "Use a real date");
  assert.equal(field.date().safeParse("2027-13-01").success, false);
  assert.equal(field.date().safeParse("2028-02-29").success, true);
  assert.equal(field.date().safeParse("2027-02-29").success, false);
  assert.equal(field.password().safeParse("short").success, false);
  assert.equal(field.password().safeParse("").success, true);
  assert.equal(field.number().parse("12.5"), 12.5);
  assert.equal(field.boolean().parse(0), false);
  assert.equal(field.boolean().parse(1), true);
  assert.equal(field.select(["open", "done"] as const).safeParse("other").success, false);
});

test("defineSchema adds is_active (default true)", () => {
  const schema = defineSchema({ code: field.text("Code") });
  assert.deepEqual(schema.parse({ code: "A1" }), { code: "A1", is_active: true });
});

test("select supports a field message and preserves exact option types", () => {
  const options = ["open", "done"] as const;
  const select = field.select(options, "Choose a status");
  const plain = field.select(options);
  const valid: ReturnType<typeof select.parse> = "open";
  // @ts-expect-error Values outside the options must remain invalid.
  const invalid: ReturnType<typeof select.parse> = "other";
  assert.equal(select.parse(valid), "open");
  assert.equal(plain.parse("done"), "done");
  for (const value of ["", undefined, "other"]) {
    const named = select.safeParse(value);
    const defaulted = plain.safeParse(value);
    assert.equal(named.success, false);
    assert.equal(defaulted.success, false);
    if (!named.success) assert.equal(named.error.issues[0]?.message, "Choose a status");
    if (!defaulted.success)
      assert.deepEqual(defaulted.error.issues, z.enum(options).safeParse(value).error?.issues);
  }
  assert.equal(select.safeParse(invalid).success, false);
});

test("optional fields accept missing, blank and null values as null", () => {
  const optionalEmail = field.optional(field.email());
  assert.equal(optionalEmail.parse(undefined), null);
  assert.equal(optionalEmail.parse(""), null);
  assert.equal(optionalEmail.parse(null), null);
  assert.equal(optionalEmail.parse("person@example.test"), "person@example.test");
  assert.equal(field.optional(field.number()).parse(""), null);
  assert.equal(field.optional(field.date()).parse(null), null);
  assert.equal(field.optional(field.date()).safeParse("2027-02-30").success, false);
});

test("date-time fields accept exact UTC timestamps only", () => {
  const dateTime = field.dateTime();
  assert.equal(dateTime.parse("2027-01-31 18:30:00"), "2027-01-31 18:30:00");
  for (const value of ["2027-02-30 18:30:00", "2027-01-31T18:30:00Z", "2027-01-31 25:30:00"]) {
    assert.equal(dateTime.safeParse(value).success, false);
  }
  assert.equal(field.optional(dateTime).parse(""), null);
});

test("numbers require a value and accept numeric text without coercing blanks or booleans", () => {
  const number = field.number();
  for (const value of ["", "  ", null, undefined]) {
    const result = number.safeParse(value);
    assert.equal(result.success, false);
    if (!result.success) assert.equal(result.error.issues[0]?.message, "Required");
    assert.equal(field.optional(number).parse(value), null);
  }
  assert.equal(number.parse("12.5"), 12.5);
  assert.equal(number.parse(0), 0);
  assert.equal(number.parse("0"), 0);
  assert.equal(number.parse("-10"), -10);
  assert.equal(number.safeParse("abc").success, false);
  assert.equal(number.safeParse(true).success, false);
  for (const value of ["", "  ", null, undefined]) {
    const named = field.number("Share % is required").safeParse(value);
    assert.equal(named.success, false);
    if (!named.success) assert.equal(named.error.issues[0]?.message, "Share % is required");
  }
});

test("lines validate child rows and optional minimum counts", () => {
  const line = defineSchema({ sample_type: field.text("Sample type") });
  const lines = field.lines(line);
  assert.deepEqual(lines.parse([{ uuid: "Abc12345", sample_type: "Water" }]), [
    { sample_type: "Water", is_active: true, uuid: "Abc12345" },
  ]);
  assert.equal(lines.safeParse([{ uuid: "bad", sample_type: "Water" }]).success, false);
  assert.equal(field.lines(line, { min: 1 }).safeParse([]).success, false);
  assert.equal(field.lines(line).safeParse([]).success, true);
});

test("toOptions makes readable labels", () => {
  assert.deepEqual(toOptions(["in_stock", "sa"]), [
    { value: "in_stock", label: "In stock" },
    { value: "sa", label: "Sa" },
  ]);
});

test("permissions: six per module, * means everything", () => {
  assert.deepEqual(modulePermissions("users"), [
    "users.view",
    "users.create",
    "users.update",
    "users.delete",
    "users.restore",
    "users.export",
  ]);
  assert.equal(allowed({ permissions: ["*"] }, "users.delete"), true);
  assert.equal(allowed({ permissions: ["users.view"] }, "users.delete"), false);
  assert.equal(allowed(null, "users.view"), false);
});
