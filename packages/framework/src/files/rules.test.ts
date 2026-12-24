import assert from "node:assert/strict";
import { test } from "node:test";
import { field, defineSchema } from "@codexsun/contracts";
import { column } from "../database/columns.ts";
import { allFileRules, fileLimit, permits } from "./rules.ts";
import { cleanName, sniff, validateFilesDir } from "./storage.ts";

test("private field limits, permissions and decimal columns", () => {
  const schema = defineSchema({ photo: field.image(), photos: field.images({ max: 4 }), scan: field.file({ maxBytes: 123, open: ["a", "b"] }) });
  const rules = allFileRules(schema, []);
  assert.equal(rules.get("photos")?.max, 4);
  assert.equal(fileLimit(rules.get("photo")!, "image/png"), 5 * 1024 * 1024);
  assert.equal(fileLimit(fieldRule("file"), "application/pdf"), 10 * 1024 * 1024);
  assert.equal(fileLimit(rules.get("scan")!, "application/pdf"), 123);
  assert.equal(schema.parse({}).photo, null);
  assert.deepEqual(schema.parse({}).photos, []);
  assert.equal(permits({ uuid: "u", name: "U", role: "user", permissions: ["b"] }, ["a", "b"]), true);
  assert.deepEqual(column.decimal("latitude", 10, 7).slice(0, 2), ["latitude", "decimal(10, 7)"]);
  assert.throws(() => column.decimal("bad", 2, 3));
});
function fieldRule(kind: "file") {
  return { kind, max: 1 };
}

test("file signatures and names reject active content and paths", () => {
  assert.equal(sniff(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'>")), undefined);
  assert.equal(sniff(Buffer.from("%PDF-1.7")), "application/pdf");
  assert.throws(() => cleanName("../secret.jpg"));
  assert.throws(() => cleanName("..\\secret.jpg"));
  assert.equal(cleanName(" hello\u0000.png "), "hello.png");
  assert.throws(() => validateFilesDir("C:/app", "C:/app/dist/private"));
});
