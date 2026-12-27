const { Long } = require("bson");

function serializeFinancialCents(value) {
  if (typeof value === "bigint") return value.toString(10);
  if (Long.isLong(value)) return value.toBigInt().toString(10);
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value).toString(10);
  throw new TypeError("Financial cents must be a BigInt, BSON Long, or safe integer Number.");
}

function serializeValue(value, centsContext = false) {
  if (Long.isLong(value)) return serializeFinancialCents(value);
  if (typeof value === "bigint") return serializeFinancialCents(value);
  if (typeof value === "number" && centsContext) return serializeFinancialCents(value);
  if (Array.isArray(value)) return value.map((item) => serializeValue(item, centsContext));
  if (value == null || typeof value !== "object") return value;

  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;

  return Object.fromEntries(Object.entries(value).map(([key, fieldValue]) => {
    return [key, serializeValue(fieldValue, /Cents$/.test(key))];
  }));
}

function serializeFinancialCentsFields(value) {
  return serializeValue(value);
}

// Aggregation results are plain objects, so Mongoose document toJSON transforms do not run.
// Apply serializeFinancialCentsFields to every financial API aggregation response before JSON serialization.
module.exports = { serializeFinancialCents, serializeFinancialCentsFields };
