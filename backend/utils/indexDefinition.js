const ALLOWED_INDEX_OPTIONS = new Set([
  "v",
  "key",
  "name",
  "ns",
  "unique",
  "sparse",
  "partialFilterExpression",
  "collation",
]);

function sameOrderedObject(actual, expected) {
  if (!actual || typeof actual !== "object" || Array.isArray(actual)) return false;
  const a = Object.entries(actual);
  const e = Object.entries(expected);
  return a.length === e.length &&
    e.every(([key, value], index) =>
      a[index]?.[0] === key && a[index]?.[1] === value
    );
}

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function canonicalDeepEqual(actual, expected) {
  if (actual === expected) return true;
  if (actual === null || expected === null) return false;
  if (typeof actual !== typeof expected) return false;
  if (Array.isArray(actual) || Array.isArray(expected)) {
    if (!Array.isArray(actual) || !Array.isArray(expected)) return false;
    if (actual.length !== expected.length) return false;
    return actual.every((item, index) => canonicalDeepEqual(item, expected[index]));
  }
  if (isPlainObject(actual) && isPlainObject(expected)) {
    const actualKeys = Object.keys(actual).sort();
    const expectedKeys = Object.keys(expected).sort();
    if (actualKeys.length !== expectedKeys.length) return false;
    return actualKeys.every((key, index) =>
      key === expectedKeys[index] && canonicalDeepEqual(actual[key], expected[key])
    );
  }
  return false;
}

function matchesIndex(actual, expected) {
  if (!actual || !expected) return false;
  if (!sameOrderedObject(actual.key, expected.key)) return false;
  if (actual.name !== expected.name) return false;
  if ((actual.unique === true) !== (expected.unique === true)) return false;
  if ((actual.sparse === true) !== (expected.sparse === true)) return false;

  const actualPartial = actual.partialFilterExpression;
  const expectedPartial = expected.partialFilterExpression;
  if (expectedPartial === undefined) {
    if (actualPartial !== undefined) return false;
  } else if (!canonicalDeepEqual(actualPartial, expectedPartial)) {
    return false;
  }

  // Reject index behaviors not declared in the expected definition
  // (e.g., hidden, expireAfterSeconds, wildcardProjection, background, etc.).
  if (Object.keys(actual).some((option) => !ALLOWED_INDEX_OPTIONS.has(option))) {
    return false;
  }

  // Only the default simple collation (exact { locale: "simple" }) is acceptable.
  if (actual.collation !== undefined &&
      !sameOrderedObject(actual.collation, { locale: "simple" })) {
    return false;
  }

  return true;
}

const REQUIRED_TRANSACTION_IDEMPOTENCY_INDEX = Object.freeze({
  key: Object.freeze({ accountId: 1, idempotencyKey: 1 }),
  name: "uniq_account_idempotency",
  unique: true,
});

const REQUIRED_TRANSFER_IDEMPOTENCY_INDEX = Object.freeze({
  key: Object.freeze({ sourceAccountId: 1, idempotencyKey: 1 }),
  name: "uniq_transfer_source_idempotency",
  unique: true,
});

const REQUIRED_TRANSFER_PENDING_INDEX = Object.freeze({
  key: Object.freeze({ propertyId: 1 }),
  name: "uniq_pending_property_transfer",
  unique: true,
  partialFilterExpression: Object.freeze({ state: "awaiting_target_acceptance" }),
});

module.exports = {
  ALLOWED_INDEX_OPTIONS,
  REQUIRED_TRANSACTION_IDEMPOTENCY_INDEX,
  REQUIRED_TRANSFER_IDEMPOTENCY_INDEX,
  REQUIRED_TRANSFER_PENDING_INDEX,
  canonicalDeepEqual,
  matchesIndex,
  sameOrderedObject,
};
