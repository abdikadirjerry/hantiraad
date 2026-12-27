const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { Long } = require("bson");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const PropertyTransaction = require("../models/PropertyTransaction");
const { serializeFinancialCents, serializeFinancialCentsFields } = require("../utils/financialSerialization");
const connectDB = require("../config/db");

let mongo;
const accountId = () => new mongoose.Types.ObjectId();
const common = (overrides = {}) => ({
  accountId: accountId(),
  propertyId: new mongoose.Types.ObjectId(),
  recordType: "payment",
  amountCents: 12500n,
  currency: "USD",
  recordedBy: new mongoose.Types.ObjectId(),
  idempotencyKey: `key-${new mongoose.Types.ObjectId()}`,
  requestHash: "a".repeat(64),
  transactionType: "sale",
  paymentMethod: "ZAAD",
  paymentDate: "2027-01-15",
  status: "confirmed",
  ...overrides,
});

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(mongo.getUri(), { dbName: "hantiraad_property_transaction_model_test" });
  try {
    await mongoose.connection.createCollection(PropertyTransaction.collection.name);
  } catch (error) {
    if (error.code !== 48) throw error;
  }
});

after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await PropertyTransaction.collection.deleteMany({});
});

test("production configuration and schema disable automatic index creation; explicit test setup still creates indexes", async () => {
  assert.equal(connectDB.DATABASE_OPTIONS.autoIndex, false);
  assert.equal(PropertyTransaction.schema.options.autoIndex, false);
  const indexesBeforeExplicitSetup = await PropertyTransaction.collection.indexes();
  assert.deepEqual(indexesBeforeExplicitSetup.map((index) => index.name), ["_id_"]);

  await PropertyTransaction.createIndexes();
  const indexesAfterExplicitSetup = await PropertyTransaction.collection.indexes();
  assert.ok(indexesAfterExplicitSetup.some((index) => index.name === "uniq_account_idempotency" && index.unique === true));
});

test("accepts only approved record types and payment method values", async () => {
  await assert.doesNotReject(new PropertyTransaction(common()).validate());
  await assert.rejects(new PropertyTransaction(common({ recordType: "chargeback" })).validate(), /recordType/);
  await assert.rejects(new PropertyTransaction(common({ accountId: null })).validate(), /accountId/);
  await assert.rejects(new PropertyTransaction(common({ propertyId: null })).validate(), /propertyId/);
  await assert.rejects(new PropertyTransaction(common({ paymentMethod: "Mobile Money" })).validate(), /paymentMethod/);
  await assert.rejects(new PropertyTransaction(common({ status: "pending" })).validate(), /status/);
  await assert.rejects(new PropertyTransaction(common({ currency: "EUR" })).validate(), /currency/);
  await assert.rejects(new PropertyTransaction(common({ currency: undefined })).validate(), /currency/);
  await assert.rejects(new PropertyTransaction(common({ currency: null })).validate(), /currency/);
  await assert.rejects(new PropertyTransaction(common({ notes: "control\u0085character" })).validate(), /notes/);
});

test("trims ASCII spaces and accepts only printable ASCII including internal spaces", async () => {
  const spaced = new PropertyTransaction(common({ idempotencyKey: "  idempotency key  " }));
  await assert.doesNotReject(spaced.validate());
  assert.equal(spaced.idempotencyKey, "idempotency key");

  for (const idempotencyKey of [
    "", "        ", null, undefined,
    "inside\nnewline", "inside\ttab", "nonascii-é",
    "\u00a0idempotency-key\u00a0", "\u2003idempotency-key\u2003", "idempotency\u00a0key",
  ]) {
    await assert.rejects(new PropertyTransaction(common({ idempotencyKey })).validate(), /idempotencyKey/);
  }
});

test("requires positive payment and refund amounts and non-zero signed adjustments", async () => {
  const payment = await PropertyTransaction.create(common());
  const adjustment = (amountCents) => new PropertyTransaction(common({
    accountId: payment.accountId,
    propertyId: payment.propertyId,
    recordType: "adjustment",
    amountCents,
    originalPaymentId: payment._id,
    adjustmentDate: "2027-01-16",
    reason: "Corrected agreement amount",
    transactionType: undefined,
    paymentMethod: undefined,
    paymentDate: undefined,
    status: undefined,
  }));
  await assert.doesNotReject(adjustment(500n).validate());
  await assert.doesNotReject(adjustment(-500n).validate());
  await assert.rejects(new PropertyTransaction(common({ amountCents: 0n })).validate(), /amountCents/);
  await assert.rejects(new PropertyTransaction(common({ amountCents: -1n })).validate(), /amountCents/);
  await assert.rejects(adjustment(0n).validate(), /amountCents/);

  const refund = new PropertyTransaction(common({
    accountId: payment.accountId,
    propertyId: payment.propertyId,
    recordType: "refund",
    amountCents: 1n,
    originalPaymentId: payment._id,
    refundDate: "2027-01-17",
    reason: "Returned deposit",
    transactionType: undefined,
    paymentDate: undefined,
    status: undefined,
  }));
  await assert.doesNotReject(refund.validate());
  await assert.rejects(new PropertyTransaction({ ...refund.toObject(), amountCents: 0n, _id: undefined }).validate(), /amountCents/);
  await assert.rejects(new PropertyTransaction({ ...refund.toObject(), amountCents: -1n, _id: undefined }).validate(), /amountCents/);
  await assert.rejects(new PropertyTransaction({ ...refund.toObject(), paymentMethod: "Cheque", _id: undefined }).validate(), /paymentMethod/);
});

test("requires BigInt cents, preserves integer precision, and enforces maximum boundaries", async () => {
  const maximum = 10_000_000_000_000n;
  const maxPayment = new PropertyTransaction(common({ amountCents: maximum }));
  await assert.doesNotReject(maxPayment.validate());
  await assert.rejects(new PropertyTransaction(common({ amountCents: maximum + 1n })).validate(), /amountCents/);
  const persistedPayment = await PropertyTransaction.create(common({ amountCents: maximum }));
  await assert.doesNotReject(new PropertyTransaction(common({
    accountId: persistedPayment.accountId,
    propertyId: persistedPayment.propertyId,
    recordType: "adjustment", amountCents: -maximum,
    originalPaymentId: persistedPayment._id, adjustmentDate: "2027-01-16", reason: "Large adjustment",
    transactionType: undefined, paymentMethod: undefined, paymentDate: undefined, status: undefined,
  })).validate());
  for (const amountCents of [100, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(new PropertyTransaction(common({ amountCents })).validate(), /BigInt|amountCents/);
  }
  await assert.rejects(PropertyTransaction.insertMany([common({ amountCents: Number.MAX_SAFE_INTEGER + 1 })]), /BigInt|amountCents/);
  const assignedAfterConstruction = new PropertyTransaction(common());
  assignedAfterConstruction.amountCents = Number.MAX_SAFE_INTEGER + 1;
  await assert.rejects(assignedAfterConstruction.validate(), /BigInt|amountCents/);
});

test("validates strict calendar dates and optional YYYY-MM rent periods", async () => {
  await assert.doesNotReject(new PropertyTransaction(common({ paymentDate: "2024-02-29" })).validate());
  for (const paymentDate of ["2027-02-29", "2027-13-01", "2027-1-01", "2027-01-01T00:00:00Z", "2027-04-31"]) {
    await assert.rejects(new PropertyTransaction(common({ paymentDate })).validate(), /paymentDate/);
  }
  await assert.doesNotReject(new PropertyTransaction(common({ transactionType: "rent", rentalPeriod: "2027-01" })).validate());
  await assert.rejects(new PropertyTransaction(common({ transactionType: "sale", rentalPeriod: "2027-01" })).validate(), /rentalPeriod/);
  for (const rentalPeriod of ["2027-00", "2027-13", "27-01", "2027-1"]) {
    await assert.rejects(new PropertyTransaction(common({ transactionType: "rent", rentalPeriod })).validate(), /rentalPeriod/);
  }
  await assert.doesNotReject(new PropertyTransaction(common({ transactionType: "rent", rentalPeriod: null })).validate());
});

test("adjustments and refunds require an original Payment in the same account", async () => {
  const account = accountId();
  const payment = await PropertyTransaction.create(common({ accountId: account }));
  const adjustmentData = {
    ...common({ accountId: account, propertyId: payment.propertyId, recordType: "adjustment", amountCents: -50n }),
    originalPaymentId: payment._id,
    adjustmentDate: "2027-01-16",
    reason: "Fee correction",
    transactionType: undefined,
    paymentMethod: undefined,
    paymentDate: undefined,
    status: undefined,
  };
  await assert.doesNotReject(new PropertyTransaction(adjustmentData).validate());
  await assert.rejects(new PropertyTransaction({ ...adjustmentData, adjustmentDate: "2027-02-30" }).validate(), /adjustmentDate/);
  await assert.rejects(new PropertyTransaction({ ...adjustmentData, accountId: accountId() }).validate(), /same account/);
  await assert.rejects(new PropertyTransaction({ ...adjustmentData, propertyId: new mongoose.Types.ObjectId() }).validate(), /same account and property/);
  await assert.rejects(new PropertyTransaction({ ...adjustmentData, originalPaymentId: new mongoose.Types.ObjectId() }).validate(), /same account/);
  await assert.rejects(new PropertyTransaction({ ...adjustmentData, originalPaymentId: undefined }).validate(), /originalPaymentId/);

  const adjustment = await PropertyTransaction.create(adjustmentData);
  await assert.rejects(new PropertyTransaction({ ...adjustmentData, originalPaymentId: adjustment._id }).validate(), /same account and property/);
  await assert.rejects(new PropertyTransaction({
    ...adjustmentData,
    recordType: "refund",
    originalPaymentId: adjustment._id,
    amountCents: 10n,
    adjustmentDate: undefined,
    refundDate: "2027-01-17",
    paymentMethod: "Cash",
  }).validate(), /same account/);
  await assert.rejects(new PropertyTransaction({
    ...common({ accountId: account, propertyId: payment.propertyId, recordType: "refund", amountCents: 10n }),
    originalPaymentId: payment._id,
    refundDate: "2027-02-30",
    reason: "Invalid refund date",
    transactionType: undefined,
    paymentDate: undefined,
    status: undefined,
  }).validate(), /refundDate/);
});

test("account ownership is immutable and all transaction mutations are rejected", async () => {
  const originalAccount = accountId();
  const payment = await PropertyTransaction.create(common({ accountId: originalAccount }));
  payment.accountId = accountId();
  await assert.rejects(payment.save(), /immutable|strict mode/);
  assert.equal(String(payment.accountId), String(originalAccount));
  assert.equal(String((await PropertyTransaction.findById(payment._id)).accountId), String(originalAccount));
  await assert.rejects(PropertyTransaction.updateOne({ _id: payment._id }, { $set: { accountId: accountId() } }), /immutable/);
  await assert.rejects(PropertyTransaction.updateMany({}, { $set: { accountId: accountId() } }), /immutable/);
  await assert.rejects(PropertyTransaction.findOneAndUpdate({ _id: payment._id }, { $set: { accountId: accountId() } }), /immutable/);
  await assert.rejects(PropertyTransaction.replaceOne({ _id: payment._id }, payment.toObject()), /immutable/);
  await assert.rejects(PropertyTransaction.findOneAndReplace({ _id: payment._id }, payment.toObject()), /immutable/);
  await assert.rejects(PropertyTransaction.bulkWrite([{ updateOne: { filter: { _id: payment._id }, update: { $set: { accountId: accountId() } } } }]), /immutable/);
  await assert.rejects(payment.updateOne({ $set: { accountId: accountId() } }), /immutable/);
  await assert.rejects(payment.deleteOne(), /immutable/);
  await assert.rejects(PropertyTransaction.deleteMany({ _id: payment._id }), /immutable/);
  await assert.rejects(PropertyTransaction.findOneAndDelete({ _id: payment._id }), /immutable/);
  payment.refundVersion = 1;
  await assert.rejects(payment.save(), /Refund serialization metadata/);
  await assert.rejects(PropertyTransaction.updateOne({ _id: payment._id }, { $inc: { refundVersion: 1 } }), /immutable/);
  assert.throws(() => PropertyTransaction.bumpRefundVersion({ accountId: originalAccount, paymentId: payment._id }), /active MongoDB transaction/);
});

test("serializes BigInt, BSON Long, nested aggregate fields, and safe Numbers without floating conversion", () => {
  assert.equal(serializeFinancialCents(9_007_199_254_741_111n), "9007199254741111");
  assert.equal(serializeFinancialCents(Long.fromString("-9007199254741111")), "-9007199254741111");
  assert.equal(serializeFinancialCents(12345), "12345");
  assert.throws(() => serializeFinancialCents(Number.MAX_SAFE_INTEGER + 1), /safe integer Number/);
  assert.throws(() => serializeFinancialCents(1.25), /safe integer Number/);

  const serialized = serializeFinancialCentsFields({
    totalCents: Long.fromString("9007199254741111"),
    saleRevenue: { netRevenueCents: 9_007_199_254_741_112n },
    unrelatedCount: 3,
  });
  assert.deepEqual(serialized, {
    totalCents: "9007199254741111",
    saleRevenue: { netRevenueCents: "9007199254741112" },
    unrelatedCount: 3,
  });
  assert.equal(JSON.stringify(serialized), "{\"totalCents\":\"9007199254741111\",\"saleRevenue\":{\"netRevenueCents\":\"9007199254741112\"},\"unrelatedCount\":3}");
  assert.throws(() => serializeFinancialCentsFields({ grossPaymentsCents: Number.MAX_SAFE_INTEGER + 1 }), /safe integer Number/);
});

test("recursively serializes BSON Long and BigInt array values without exposing BSON internals", () => {
  const longValue = Long.fromString("9007199254741111");
  const nestedLong = Long.fromString("-9007199254741111");
  const result = serializeFinancialCentsFields({
    amountsCents: [longValue, [nestedLong, 9007199254741112n]],
    nested: { values: [Long.fromString("42"), [7n]] },
    safeCents: 900719,
  });
  assert.deepEqual(result, {
    amountsCents: ["9007199254741111", ["-9007199254741111", "9007199254741112"]],
    nested: { values: ["42", ["7"]] },
    safeCents: "900719",
  });
  assert.equal(JSON.stringify(result).includes("high"), false);
  assert.equal(JSON.stringify(result).includes("unsigned"), false);

  const { Decimal128 } = require("bson");
  const unrelatedDecimal = Decimal128.fromString("1.25");
  assert.equal(serializeFinancialCentsFields({ unrelated: unrelatedDecimal }).unrelated, unrelatedDecimal);
  assert.throws(() => serializeFinancialCentsFields({ amountsCents: [Number.MAX_SAFE_INTEGER + 1] }), /safe integer Number/);
  assert.throws(() => serializeFinancialCentsFields({ amountsCents: [1.25] }), /safe integer Number/);
});

test("declares the unique account-scoped idempotency index and required query indexes", () => {
  const indexes = PropertyTransaction.schema.indexes();
  assert.ok(indexes.some(([keys, options]) => options.unique === true && keys.accountId === 1 && keys.idempotencyKey === 1));
  for (const key of [
    { accountId: 1, paymentDate: -1, _id: -1 },
    { accountId: 1, transactionType: 1, currency: 1, paymentDate: -1 },
    { accountId: 1, propertyId: 1, createdAt: -1, _id: -1 },
    { accountId: 1, originalPaymentId: 1, recordType: 1 },
  ]) {
    assert.ok(indexes.some(([defined]) => JSON.stringify(defined) === JSON.stringify(key)), `missing index ${JSON.stringify(key)}`);
  }
});
