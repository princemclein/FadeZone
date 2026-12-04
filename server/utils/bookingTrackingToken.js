const crypto = require("crypto");

const TRACKING_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function generateTrackingToken() {
  return crypto.randomBytes(32).toString("base64url");
}

function hashTrackingToken(token) {
  if (typeof token !== "string" || !TRACKING_TOKEN_PATTERN.test(token)) {
    return null;
  }

  return crypto.createHash("sha256").update(token, "ascii").digest("hex");
}

module.exports = { generateTrackingToken, hashTrackingToken };
