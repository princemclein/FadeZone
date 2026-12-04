// shortcut: update this static prefix range when new 09XX prefixes are allocated.
const VALID_PH_MOBILE_PREFIX = /^(?:090[4-9]|091[02-9]|09[2-8][0-9]|099[1-9])$/;

function normalizePhilippineMobileNumber(value) {
  if (typeof value !== "string") return null;

  const input = value.trim();
  let normalized;

  if (/^09\d{9}$/.test(input)) {
    normalized = input;
  } else if (/^\+639\d{9}$/.test(input)) {
    normalized = `0${input.slice(3)}`;
  } else if (/^639\d{9}$/.test(input)) {
    normalized = `0${input.slice(2)}`;
  } else {
    return null;
  }

  return VALID_PH_MOBILE_PREFIX.test(normalized.slice(0, 4))
    ? normalized
    : null;
}

module.exports = normalizePhilippineMobileNumber;
