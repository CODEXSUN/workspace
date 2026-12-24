import assert from "node:assert/strict";
import { test } from "node:test";
import { parseFormTabs } from "./form-options.ts";

test("form tabs validate fields and preserve ordering", () => {
  assert.deepEqual(
    parseFormTabs("Request:client,received_on;Buyer:buyer_name", [
      "client",
      "received_on",
      "buyer_name",
    ]),
    [
      { id: "request", label: "Request", fields: ["client", "received_on"] },
      { id: "buyer", label: "Buyer", fields: ["buyer_name"] },
    ],
  );
  assert.throws(() => parseFormTabs("Request:missing", ["client"]), /Unknown tab field/);
  assert.throws(
    () => parseFormTabs("Request:client;Buyer:client", ["client"]),
    /more than one tab/,
  );
  assert.throws(() => parseFormTabs("General:client", ["client"]), /reserved tab/);
});
