const path = require("path");

const STORED_RECEIPT_PATH =
  /^uploads\/receipts\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.(?:jpg|png|webp))$/i;

function resolveReceiptFilePath(receiptPath, receiptDirectory) {
  if (typeof receiptPath !== "string") return null;

  const match = STORED_RECEIPT_PATH.exec(receiptPath);

  if (!match) return null;

  const directory = path.resolve(receiptDirectory);
  const filePath = path.resolve(directory, match[1]);
  const relativePath = path.relative(directory, filePath);

  if (
    !relativePath ||
    relativePath === ".." ||
    relativePath.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativePath)
  ) {
    return null;
  }

  return filePath;
}

module.exports = resolveReceiptFilePath;
