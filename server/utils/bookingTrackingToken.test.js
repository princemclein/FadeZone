const assert = require("node:assert/strict");
const test = require("node:test");
const {
  generateTrackingToken,
  hashTrackingToken,
} = require("./bookingTrackingToken");

test("generates unique 256-bit tracking tokens and fixed-size hashes", () => {
  const firstToken = generateTrackingToken();
  const secondToken = generateTrackingToken();

  assert.match(firstToken, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(firstToken, secondToken);
  assert.match(hashTrackingToken(firstToken), /^[a-f0-9]{64}$/);
  assert.equal(hashTrackingToken(firstToken), hashTrackingToken(firstToken));
});

test("rejects malformed tracking tokens before hashing", () => {
  for (const token of [null, "", "FZ-1234", "a".repeat(42), "a".repeat(44)]) {
    assert.equal(hashTrackingToken(token), null);
  }
});
