const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { Long } = require("bson");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const PropertyTransaction = require("../models/PropertyTransaction");
const { serializeFinancialCentsFields } = require("../utils/financialSerialization");

let mongo;
const accountId = new mongoose.Types.ObjectId();
const propertyId = new mongoose.Types.ObjectId();
const recordedBy = new mongoose.Types.ObjectId();
const hash = "b".repeat(64);

const paymentDocument = (index, amountCents = 10_000_000_000_000n) => ({
  accountId,
  propertyId,
  recordType: "payment",
  amountCents,
  currency: "USD",
  recordedBy,
  idempotencyKey: `integration-key-${index}`,
  requestHash: hash,
  transactionType: "sale",
  paymentMethod: "ZAAD",
  paymentDate: "2027-01-15",
  status: "confirmed",
});

function exactInteger(value) {
  if (typeof value === "bigint") return value;
  if (Long.isLong(value)) return value.toBigInt();
  throw new TypeError(`Expected BSON int64 or BigInt, got ${typeof value}.`);
}

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(mongo.getUri(), { dbName: "hantiraad_property_transaction_bigint_test" });
  await PropertyTransaction.createIndexes();
});

after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

test("persists BSON int64, aggregates beyond Number.MAX_SAFE_INTEGER, and serializes exact cents", async () => {
  const first = await PropertyTransaction.create(paymentDocument("first", 10_000_000_000_000n));
  assert.equal(first.amountCents, 10_000_000_000_000n);

  const raw = await mongoose.connection.db.collection(PropertyTransaction.collection.name).findOne(
    { _id: first._id },
    { promoteLongs: false },
  );
  assert.ok(Long.isLong(raw.amountCents), "MongoDB must store cents as BSON int64");
  assert.equal(raw.amountCents.toBigInt(), 10_000_000_000_000n);
  assert.equal(JSON.parse(JSON.stringify(first)).amountCents, "10000000000000");

  const remaining = Array.from({ length: 900 }, (_, index) => paymentDocument(`bulk-${index}`, 10_000_000_000_000n));
  await PropertyTransaction.insertMany(remaining);
  await PropertyTransaction.create({
    ...paymentDocument("negative-adjustment", -123n),
    recordType: "adjustment",
    originalPaymentId: first._id,
    adjustmentDate: "2027-01-16",
    reason: "Exact signed aggregation check",
    transactionType: undefined,
    paymentMethod: undefined,
    paymentDate: undefined,
    status: undefined,
  });

  const [result] = await PropertyTransaction.aggregate([
    { $match: { accountId } },
    { $group: { _id: null, totalCents: { $sum: "$amountCents" } } },
  ]);
  assert.ok(Long.isLong(result.totalCents) || typeof result.totalCents === "bigint");
  assert.equal(exactInteger(result.totalCents), 9_009_999_999_999_877n);
  const serializedAggregation = serializeFinancialCentsFields(result);
  assert.equal(serializedAggregation.totalCents, "9009999999999877");
  assert.equal(JSON.stringify(serializedAggregation), "{\"_id\":null,\"totalCents\":\"9009999999999877\"}");
  assert.equal(JSON.stringify(serializedAggregation).includes("high"), false);
});

test("the unique account/idempotency index rejects a real duplicate in the disposable database", async () => {
  await PropertyTransaction.create(paymentDocument("unique-check", 10n));
  await assert.rejects(PropertyTransaction.create(paymentDocument("unique-check", 11n)), (error) => error.code === 11000);
  assert.equal(await PropertyTransaction.countDocuments({ accountId, idempotencyKey: "integration-key-unique-check" }), 1);
});
