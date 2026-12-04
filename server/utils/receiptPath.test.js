const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const resolveReceiptFilePath = require("./receiptPath");

const receiptDirectory = path.resolve("server", "uploads", "receipts");
const uuid = "9a27cf31-1ca4-482a-8fe1-22ef53837280";

test("resolves generated receipt filenames inside the receipt directory", () => {
  for (const extension of ["jpg", "png", "webp"]) {
    assert.equal(
      resolveReceiptFilePath(
        `uploads/receipts/${uuid}.${extension}`,
        receiptDirectory,
      ),
      path.join(receiptDirectory, `${uuid}.${extension}`),
    );
  }
});

test("rejects paths that are not generated receipt filenames", () => {
  for (const receiptPath of [
    `uploads/receipts/../${uuid}.jpg`,
    `uploads/receipts/${uuid}.svg`,
    `uploads/receipts\\${uuid}.jpg`,
    `uploads/receipts/${uuid}.jpg/../../server.js`,
    null,
  ]) {
    assert.equal(resolveReceiptFilePath(receiptPath, receiptDirectory), null);
  }
});
