import assert from "node:assert/strict";
import { test } from "node:test";
import { fieldConfig, moduleField, parseFields } from "./fields.ts";

test("field markers parse optional, unique and combined fields", () => {
  assert.deepEqual(parseFields("phone:phone?,email:email?!,name:text!,due:date?"), [
    { name: "phone", type: "phone", optional: true, unique: false },
    { name: "email", type: "email", optional: true, unique: true },
    { name: "name", type: "text", optional: false, unique: true },
    { name: "due", type: "date", optional: true, unique: false },
  ]);
});

test("code fields parse yearly sequence options and stay read-only in the generated form", () => {
  assert.deepEqual(parseFields("code:code(CL),receipt:code(CRN,yearly)"), [
    { name: "code", type: "code", optional: false, unique: true, prefix: "CL", yearly: false, start: 1 },
    { name: "receipt", type: "code", optional: false, unique: true, prefix: "CRN", yearly: true, start: 1 },
  ]);
  const generated = moduleField(parseFields("code:code(CL)")[0]!, "item");
  assert.equal(generated.zod, "field.code()");
  assert.equal(generated.column, 'column.code("code", false)');
  assert.match(fieldConfig(parseFields("code:code(CL)")[0]!), /readOnly: true/u);
});

test("code fields accept a pattern and starting counter", () => {
  const [field] = parseFields("code:code(CRN,yearly,{prefix}{yy}-{n},start=1001)");
  assert.equal(field?.prefix, "CRN");
  assert.equal(field?.yearly, true);
  assert.equal(field?.codePattern, "{prefix}{yy}-{n}");
  assert.equal(field?.start, 1001);
  assert.throws(() => parseFields("code:code(CRN,yearly,{prefix}-{n})"), /must include/u);
});

test("unsupported markers and duplicate modifiers fail clearly", () => {
  assert.throws(() => parseFields("email:email??"), /repeats/u);
  assert.throws(() => parseFields("password:password!"), /cannot be unique/u);
  assert.throws(() => parseFields("code:code(lower)"), /Invalid code prefix/u);
});
