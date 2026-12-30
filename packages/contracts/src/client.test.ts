import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, request, resourceClient } from "./client.ts";

test("request keeps the record-in-use code and reference counts", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        code: "record-in-use",
        title: "This district is used.",
        usages: [{ label: "Cities", count: 38 }],
      }),
      { status: 409, headers: { "content-type": "application/problem+json" } },
    );
  try {
    await assert.rejects(request("/api/districts/123"), (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.code, "record-in-use");
      assert.deepEqual(error.usages, [{ label: "Cities", count: 38 }]);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("resource clients send the explicit suspend action", async () => {
  const originalFetch = globalThis.fetch;
  let captured: { url?: string; method?: string } = {};
  globalThis.fetch = async (input, init) => {
    captured = { url: String(input), method: init?.method };
    return new Response(JSON.stringify({ uuid: "abc12345" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  try {
    await resourceClient<{ uuid: string }, Record<string, unknown>>("/api/districts").suspend(
      "abc12345",
    );
    assert.deepEqual(captured, { url: "/api/districts/abc12345/suspend", method: "POST" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
