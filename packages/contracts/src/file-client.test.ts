import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "./client.ts";
import { field } from "./fields.ts";
import { fileClient } from "./file-client.ts";

test("decimal rules enforce precision and scale", () => {
  const rule = field.decimal(10, 7);
  assert.equal(rule.parse("123.1234567"), 123.1234567);
  assert.equal(rule.safeParse("1000").success, false);
  assert.equal(rule.safeParse("0.12345678").success, false);
  assert.equal(rule.safeParse(1e-7).success, true);
  assert.equal(rule.safeParse("").success, false);
  assert.throws(() => field.decimal(2, 3));
});

test("private upload uses multipart, reports progress and preserves server errors", async () => {
  const original = globalThis.XMLHttpRequest;
  let opened = "";
  let sent: FormData | undefined;
  class FakeXHR {
    upload = { onprogress: (_event: unknown) => {} };
    status = 422;
    responseText = JSON.stringify({ title: "The photo is too large." });
    onload = () => {};
    open(method: string, path: string) {
      opened = `${method} ${path}`;
    }
    setRequestHeader() {}
    send(data: FormData) {
      sent = data;
      this.upload.onprogress({ lengthComputable: true, loaded: 1, total: 2 });
      this.onload();
    }
  }
  globalThis.XMLHttpRequest = FakeXHR as unknown as typeof XMLHttpRequest;
  try {
    const api = fileClient("/api/samples");
    let progress = 0;
    await assert.rejects(
      api.upload("samples.photos", new File(["x"], "photo.png", { type: "image/png" }), {
        onProgress: (value) => {
          progress = value;
        },
      }),
      (error) =>
        error instanceof ApiError &&
        error.message === "The photo is too large." &&
        error.status === 422,
    );
    assert.equal(opened, "POST /api/samples/files?field=samples.photos");
    assert.equal(progress, 50);
    assert.ok(sent?.get("file"));
    assert.equal(api.url("AB12", "a/b", true), "/api/samples/AB12/files/a%2Fb/thumb");
  } finally {
    globalThis.XMLHttpRequest = original;
  }
});
