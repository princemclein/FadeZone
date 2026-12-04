const assert = require("node:assert/strict");
const test = require("node:test");
const normalizePhilippineMobileNumber = require("./philippineMobile");

test("normalizes valid Philippine mobile formats", () => {
  for (const [input, expected] of [
    ["09171234567", "09171234567"],
    ["+639171234567", "09171234567"],
    ["639171234567", "09171234567"],
    ["  +639622345678  ", "09622345678"],
  ]) {
    assert.equal(normalizePhilippineMobileNumber(input), expected);
  }
});

test("rejects malformed, incomplete, and unassigned mobile numbers", () => {
  for (const input of [
    null,
    9171234567,
    "",
    "0917123456",
    "+63917123456",
    "6390171234567",
    "0917 123 4567",
    "08171234567",
    "09001234567",
    "09111234567",
  ]) {
    assert.equal(normalizePhilippineMobileNumber(input), null, String(input));
  }
});
