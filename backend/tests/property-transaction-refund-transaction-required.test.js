const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const { MongoMemoryServer } = require("mongodb-memory-server");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "hantiraad-refund-transaction-required-test-secret";

const { app } = require("../server");
const User = require("../models/User");
const Property = require("../models/Property");
const PropertyTransaction = require("../models/PropertyTransaction");
const { ensurePersonalAccount } = require("../services/agentAccountService");

let mongo;
let owner;
let account;
let payment;

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri(), { dbName: "hantiraad_refund_transaction_required_test" });
  await PropertyTransaction.createIndexes();
  owner = await User.create({
    name: "Refund Transaction Owner",
    email: "refund-transaction-owner@example.com",
    phone: "+252610088888",
    password: "not-used-password-hash",
    role: "agent",
    isActive: true,
    agentApprovalStatus: "approved",
  });
  account = await ensurePersonalAccount(owner);
  const property = await Property.create({
    title: "Refund Transaction Property",
    description: "A local fixture used to verify refund transaction capability failure.",
    price: 1000,
    listingType: "sale",
    propertyCategory: "house",
    location: { district: "Hodan" },
    agent: owner._id,
    accountId: account._id,
    status: "approved",
    availability: "available",
  });
  payment = await PropertyTransaction.create({
    accountId: account._id,
    propertyId: property._id,
    recordType: "payment",
    amountCents: 100n,
    currency: "USD",
    recordedBy: owner._id,
    idempotencyKey: "standalone-parent-01",
    requestHash: "c".repeat(64),
    transactionType: "sale",
    paymentMethod: "Cash",
    paymentDate: "2027-01-15",
    status: "confirmed",
  });
});

after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

test("refund creation fails closed on standalone MongoDB and leaves no Refund", async () => {
  const response = await request(app)
    .post(`/api/property-transactions/${payment._id}/refunds`)
    .set("Authorization", `Bearer ${jwt.sign({ id: String(owner._id) }, process.env.JWT_SECRET)}`)
    .set("x-agent-account-id", String(account._id))
    .set("Idempotency-Key", "standalone-refund-01")
    .send({ amountCents: "50", refundDate: "2027-01-16", paymentMethod: "Cash", reason: "Standalone fail closed" });

  assert.equal(response.status, 503);
  assert.equal(response.body.code, "PAYMENT_STORAGE_UNAVAILABLE");
  assert.equal(await PropertyTransaction.countDocuments({ accountId: account._id, recordType: "refund" }), 0);
});
