import assert from "node:assert/strict";
import { test } from "node:test";
import { LoginFailureLimiter, clientAddress } from "./login-protection.ts";

const WINDOW = 15 * 60 * 1000;

test("the email limit locks after five failures and expires after fifteen minutes", () => {
  let now = 1_000;
  const limiter = new LoginFailureLimiter({ now: () => now });
  for (let attempt = 1; attempt < 5; attempt += 1)
    assert.equal(limiter.recordFailure("email:lab@example.test", 5), null);
  assert.equal(limiter.recordFailure("email:lab@example.test", 5), 900);
  assert.equal(limiter.retryAfter("email:lab@example.test", 5), 900);
  now += WINDOW;
  assert.equal(limiter.retryAfter("email:lab@example.test", 5), null);
});

test("the address limit counts thirty failures and stays separate for each address", () => {
  let now = 5_000;
  const limiter = new LoginFailureLimiter({ now: () => now });
  for (let attempt = 1; attempt < 30; attempt += 1)
    assert.equal(limiter.recordFailure("address:198.51.100.20", 30), null);
  assert.equal(limiter.recordFailure("address:198.51.100.20", 30), 900);
  assert.equal(limiter.retryAfter("address:198.51.100.21", 30), null);
  now += WINDOW;
  assert.equal(limiter.retryAfter("address:198.51.100.20", 30), null);
});

test("clearing an email removes its failures", () => {
  const limiter = new LoginFailureLimiter({ now: () => 1_000 });
  for (let attempt = 0; attempt < 4; attempt += 1)
    limiter.recordFailure("email:lab@example.test", 5);
  limiter.clear("email:lab@example.test");
  for (let attempt = 0; attempt < 4; attempt += 1)
    assert.equal(limiter.recordFailure("email:lab@example.test", 5), null);
  assert.equal(limiter.recordFailure("email:lab@example.test", 5), 900);
});

test("the limiter cleans expired keys and caps its memory", () => {
  let now = 1_000;
  const limiter = new LoginFailureLimiter({ now: () => now, maxEntries: 2 });
  limiter.recordFailure("email:a@example.test", 1);
  limiter.recordFailure("email:b@example.test", 1);
  assert.equal(limiter.size, 2);
  limiter.recordFailure("email:c@example.test", 1);
  assert.equal(limiter.size, 2);
  assert.equal(limiter.retryAfter("email:a@example.test", 1), null);
  now += WINDOW;
  assert.equal(limiter.retryAfter("email:c@example.test", 1), null);
  assert.equal(limiter.size, 0);
});

test("forwarded addresses are used only for a configured direct proxy", () => {
  assert.equal(clientAddress("192.0.2.10", "203.0.113.5, 198.51.100.8", ""), "192.0.2.10");
  assert.equal(
    clientAddress("192.0.2.10", "198.51.100.77, 203.0.113.5, 198.51.100.8", "192.0.2.10, 198.51.100.8"),
    "203.0.113.5",
  );
  assert.equal(
    clientAddress("192.0.2.11", "203.0.113.5", "192.0.2.10"),
    "192.0.2.11",
  );
  assert.equal(clientAddress(undefined, undefined, ""), "unknown");
});
