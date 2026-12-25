import assert from "node:assert/strict";
import { test } from "node:test";
import { compareMigrationPlan } from "./db-commands.ts";

test("database compare migration plans keep each entity's migrations together and order line tables after parents", () => {
  const plan = compareMigrationPlan("texlabs", {
    entities: [
      { slug: "clients", order: 102 },
      { slug: "test-requests", order: 105 },
      { slug: "request-samples", order: 106, lineOf: "test-requests" },
      { slug: "test-result-rows", order: 110, lineOf: "test-results" },
      { slug: "test-results", order: 109 },
    ],
  });
  assert.deepEqual(plan, [
    [["102_texlabs_clients"], ["105_texlabs_test_requests"], ["109_texlabs_test_results"]],
    [["106_texlabs_request_samples"], ["110_texlabs_test_result_rows"]],
  ]);
});
