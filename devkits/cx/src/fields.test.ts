import assert from "node:assert/strict";
import { test } from "node:test";
import { fieldConfig, moduleField, parseFields } from "./fields.ts";

test("private files and decimal fields generate matching rules and columns", () => {
  const fields = parseFields(
    "portrait:image,scans:images(max=10),document:file,latitude:decimal(10,7)?",
  );
  assert.deepEqual(
    fields.map((f) => moduleField(f, "sample").zod),
    [
      "field.image()",
      "field.images({ max: 10 })",
      "field.file()",
      "field.optional(field.decimal(10, 7))",
    ],
  );
  assert.deepEqual(
    fields.map((f) => moduleField(f, "sample").column),
    [
      'column.image("portrait")',
      'column.images("scans")',
      'column.file("document")',
      'column.decimal("latitude", 10, 7, true)',
    ],
  );
  assert.match(fieldConfig(fields[1]!), /type: "images", max: 10/u);
  for (const value of [
    "image?",
    "file!",
    "images(max=0)",
    "images(foo=2)",
    "image(1)",
    "decimal(2,3)",
    "decimal(66,0)",
    "decimal(10,7)!",
  ])
    assert.throws(() => parseFields(`value:${value}`), value);
});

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
    {
      name: "code",
      type: "code",
      optional: false,
      unique: true,
      prefix: "CL",
      yearly: false,
      start: 1,
    },
    {
      name: "receipt",
      type: "code",
      optional: false,
      unique: true,
      prefix: "CRN",
      yearly: true,
      start: 1,
    },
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

test("yes/no aliases, tick references and child lines parse into typed fields", () => {
  assert.deepEqual(
    parseFields(
      "approved:yesno,active:bool,tests:ticks(lab-tests),samples:lines(sample,min=1,max=12)",
    ),
    [
      { name: "approved", type: "bool", optional: false, unique: false },
      { name: "active", type: "bool", optional: false, unique: false },
      { name: "tests", type: "ticks", optional: false, unique: false, ref: "lab-tests" },
      {
        name: "samples",
        type: "lines",
        optional: false,
        unique: false,
        sample: "sample",
        min: 1,
        max: 12,
      },
    ],
  );
  assert.deepEqual(parseFields("samples:lines(sample)")[0], {
    name: "samples",
    type: "lines",
    optional: false,
    unique: false,
    sample: "sample",
  });
});

test("reference fields accept optional values and reject invalid markers", () => {
  assert.deepEqual(parseFields("shop_id:ref(shops), owner_id:ref(users)?")[1], {
    name: "owner_id", type: "ref", optional: true, unique: false, ref: "users",
  });
  assert.throws(() => parseFields("shop:ref(shops)"), /end in _id/u);
  assert.throws(() => parseFields("shop_id:ref(shops)!"), /cannot use !/u);
  assert.throws(() => parseFields("shop_id:ref(shop_id)"), /module slug/u);
});

test("invalid collection references and bounds fail clearly", () => {
  for (const input of [
    "tests:ticks()",
    "tests:ticks(lab_tests)",
    "tests:ticks(lab-tests)?",
    "samples:lines(sample,min=-1)",
    "samples:lines(sample,min=3,max=2)",
    "samples:lines(sample,min=1,min=2)",
    "samples:lines(sample,max=9007199254740992)",
    "samples:lines(sample,min=1,)",
    "samples:lines(sample,other=1)",
    "samples:lines(sample)!",
    "samples:lines(sample min=1)",
  ])
    assert.throws(() => parseFields(input), input);
});
