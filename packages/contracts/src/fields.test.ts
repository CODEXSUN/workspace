import assert from "node:assert/strict";
import { test } from "node:test";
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

test("optional fields accept missing, blank and null values as null", () => {
  const optionalEmail = field.optional(field.email());
  assert.equal(optionalEmail.parse(undefined), null);
  assert.equal(optionalEmail.parse(""), null);
  assert.equal(optionalEmail.parse(null), null);
  assert.equal(optionalEmail.parse("person@example.test"), "person@example.test");
  assert.equal(field.optional(field.number()).parse(""), null);
  assert.equal(field.optional(field.date()).parse(null), null);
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
