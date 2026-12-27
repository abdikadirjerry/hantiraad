const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "hantiraad-property-transfer-test-secret-2026";

const { app } = require("../server");
const User = require("../models/User");
const Property = require("../models/Property");
const PropertyTransaction = require("../models/PropertyTransaction");
const PropertyTransfer = require("../models/PropertyTransfer");
const AgentAccount = require("../models/AgentAccount");
const AgentSubscription = require("../models/AgentSubscription");
const AccountMembership = require("../models/AccountMembership");
const { createAgencyAccount, ensurePersonalAccount } = require("../services/agentAccountService");
const { assertTransferIndexesReady, idempotencyKey } = require("../services/propertyTransferService");

let mongo;
const token = (user) => jwt.sign({ id: String(user._id) }, process.env.JWT_SECRET);
const agent = (email) => User.create({ name: email, email, phone: `+25261${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, password: "hash", role: "agent", isActive: true, agentApprovalStatus: "approved" });
const scoped = (method, path, user, accountId) => {
  const value = String(accountId);
  assert.match(value, /^[a-f\d]{24}$/i, `test account ID must be a MongoDB ObjectId: ${value}`);
  return request(app)[method](path).set("Authorization", `Bearer ${token(user)}`).set("x-agent-account-id", value);
};

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(mongo.getUri(), { dbName: "hantiraad_property_transfer_test" });
  await Promise.all([PropertyTransfer.createIndexes(), PropertyTransaction.createIndexes()]);
});
after(async () => { if (mongoose.connection.readyState) await mongoose.disconnect(); if (mongo) await mongo.stop(); });
beforeEach(async () => {
  await Promise.all([User.deleteMany({}), Property.deleteMany({}), PropertyTransaction.collection.deleteMany({}), PropertyTransfer.collection.deleteMany({}), AgentAccount.deleteMany({}), AgentSubscription.deleteMany({}), AccountMembership.deleteMany({})]);
});

test("transfer idempotency keys accept printable ASCII and reject invalid input", () => {
  assert.equal(idempotencyKey("  transfer-key-01  "), "transfer-key-01");
  assert.equal(idempotencyKey("key with spaces 01"), "key with spaces 01");
  assert.throws(() => idempotencyKey("transfer-\u00e9-key"), { code: "VALIDATION_ERROR" });
  assert.throws(() => idempotencyKey("short"), { code: "VALIDATION_ERROR" });
  assert.throws(() => idempotencyKey("        "), { code: "VALIDATION_ERROR" });
  assert.throws(() => idempotencyKey("x".repeat(129)), { code: "VALIDATION_ERROR" });
});

test("transfer index readiness fails closed when required indexes are missing", async () => {
  const originalIndexes = PropertyTransfer.collection.indexes;
  try {
    PropertyTransfer.collection.indexes = async () => [];
    await assert.rejects(
      assertTransferIndexesReady(),
      (error) => error.code === "TRANSFER_STORAGE_UNAVAILABLE" && error.status === 503,
    );
  } finally {
    PropertyTransfer.collection.indexes = originalIndexes;
  }
});

test("two Owner confirmations transfer current ownership and keep transaction history in the original account", async () => {
  const sourceOwner = await agent("transfer-source@example.com");
  const targetOwner = await agent("transfer-target@example.com");
  const outsider = await agent("transfer-outsider@example.com");
  const source = await ensurePersonalAccount(sourceOwner);
  const target = await ensurePersonalAccount(targetOwner);
  const outsiderAccount = await ensurePersonalAccount(outsider);
  const property = await Property.create({ title: "Transferred home", description: "Property used to check ownership transfer history.", price: 100000, listingType: "sale", propertyCategory: "house", location: { district: "Hodan" }, specifications: { bedrooms: 2, bathrooms: 1 }, images: ["https://images.example/transfer.jpg"], agent: sourceOwner._id, accountId: source._id, status: "approved", availability: "available" });
  const paymentResponse = await scoped("post", "/api/property-transactions", sourceOwner, source._id).set("Idempotency-Key", "transfer-payment-key-01").send({ propertyId: String(property._id), transactionType: "sale", amountCents: "12500", currency: "USD", paymentMethod: "Cash", paymentDate: "2027-01-01" });
  assert.equal(paymentResponse.status, 201);

  const starts = await Promise.all([
    scoped("post", "/api/property-transfers", sourceOwner, source._id).set("Idempotency-Key", "transfer-start-key-01").send({ propertyId: String(property._id), targetAccountId: String(target._id) }),
    scoped("post", "/api/property-transfers", sourceOwner, source._id).set("Idempotency-Key", "transfer-start-key-02").send({ propertyId: String(property._id), targetAccountId: String(target._id) }),
  ]);
  assert.deepEqual(starts.map((response) => response.status).sort(), [201, 409]);
  const start = starts.find((response) => response.status === 201);
  assert.equal(start.status, 201);
  assert.equal(start.body.transfer.state, "awaiting_target_acceptance");
  const successfulKey = starts[0].status === 201 ? "transfer-start-key-01" : "transfer-start-key-02";
  const replay = await scoped("post", "/api/property-transfers", sourceOwner, source._id).set("Idempotency-Key", successfulKey).send({ propertyId: String(property._id), targetAccountId: String(target._id) });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.transfer.id, start.body.transfer.id);
  assert.equal((await scoped("post", `/api/property-transfers/${start.body.transfer.id}/accept`, outsider, outsiderAccount._id).send({})).status, 404);

  const beforeTransfer = await Property.findById(property._id).select("+financialVersion");
  const versionBeforeTransfer = beforeTransfer.financialVersion;

  const accept = await scoped("post", `/api/property-transfers/${start.body.transfer.id}/accept`, targetOwner, target._id).send({});
  assert.equal(accept.status, 200);
  assert.equal(accept.body.transfer.state, "completed");

  const afterTransfer = await Property.findById(property._id).select("+financialVersion");
  assert.equal(String(afterTransfer.accountId), String(target._id));
  assert.equal(afterTransfer.financialVersion, versionBeforeTransfer + 1);
  const audit = await PropertyTransfer.findById(start.body.transfer.id);
  assert.deepEqual(audit.events.map((event) => event.type), ["initiated", "accepted", "completed"]);
  const replayAccept = await scoped("post", `/api/property-transfers/${start.body.transfer.id}/accept`, targetOwner, target._id).send({});
  assert.equal(replayAccept.status, 200);

  const oldHistory = await scoped("get", `/api/property-transactions/${paymentResponse.body.payment.id}`, sourceOwner, source._id);
  const targetCannotReadOldHistory = await scoped("get", `/api/property-transactions/${paymentResponse.body.payment.id}`, targetOwner, target._id);
  assert.equal(oldHistory.status, 200);
  assert.equal(targetCannotReadOldHistory.status, 404);
  const newPayment = await scoped("post", "/api/property-transactions", targetOwner, target._id).set("Idempotency-Key", "transfer-new-payment-01").send({ propertyId: String(property._id), transactionType: "sale", amountCents: "500", currency: "USD", paymentMethod: "Cash", paymentDate: "2027-01-02" });
  assert.equal(newPayment.status, 201);
  assert.equal(String(newPayment.body.payment.accountId), String(target._id));
  assert.equal(String((await PropertyTransaction.findById(paymentResponse.body.payment.id)).accountId), String(source._id));
});

test("transfer eligibility, owner-only acceptance, duplicate pending, and legacy ownership checks fail closed", async () => {
  const sourceOwner = await agent("transfer-rules-source@example.com");
  const targetOwner = await agent("transfer-rules-target@example.com");
  const source = await ensurePersonalAccount(sourceOwner);
  const target = await ensurePersonalAccount(targetOwner);
  const pending = await Property.create({ title: "Pending transfer home", description: "Property used to verify eligibility denial rules.", price: 100000, listingType: "sale", propertyCategory: "house", location: { district: "Hodan" }, specifications: { bedrooms: 2, bathrooms: 1 }, images: ["https://images.example/transfer-pending.jpg"], agent: sourceOwner._id, accountId: source._id, status: "pending", availability: "available" });
  const denied = await scoped("post", "/api/property-transfers", sourceOwner, source._id).set("Idempotency-Key", "transfer-pending-key-01").send({ propertyId: String(pending._id), targetAccountId: String(target._id) });
  assert.equal(denied.status, 409);
  assert.equal(denied.body.code, "TRANSFER_STATE_CONFLICT");

  const approved = await Property.create({ title: "Legacy transfer home", description: "Legacy personal ownership must be verified before attaching.", price: 100000, listingType: "sale", propertyCategory: "house", location: { district: "Hodan" }, specifications: { bedrooms: 2, bathrooms: 1 }, images: ["https://images.example/transfer-legacy.jpg"], agent: sourceOwner._id, status: "approved", availability: "sold" });
  const start = await scoped("post", "/api/property-transfers", sourceOwner, source._id).set("Idempotency-Key", "transfer-legacy-key-01").send({ propertyId: String(approved._id), targetAccountId: String(target._id) });
  assert.equal(start.status, 201);
  assert.equal(String((await Property.findById(approved._id)).accountId), String(source._id));
  const result = await scoped("post", `/api/property-transfers/${start.body.transfer.id}/accept`, targetOwner, target._id).send({ accountId: String(source._id) });
  assert.equal(result.status, 400);
  assert.equal(String((await Property.findById(approved._id)).accountId), String(source._id));

  const rejected = await Property.create({ title: "Rejected transfer home", description: "Property rejected by moderation cannot be transferred.", price: 100000, listingType: "sale", propertyCategory: "house", location: { district: "Hodan" }, specifications: { bedrooms: 2, bathrooms: 1 }, images: ["https://images.example/transfer-rejected.jpg"], agent: sourceOwner._id, accountId: source._id, status: "rejected", availability: "available" });
  const rejectedStart = await scoped("post", "/api/property-transfers", sourceOwner, source._id).set("Idempotency-Key", "transfer-rejected-key-01").send({ propertyId: String(rejected._id), targetAccountId: String(target._id) });
  assert.equal(rejectedStart.status, 409);
  const archived = await Property.create({ title: "Archived transfer home", description: "Archived property cannot be transferred.", price: 100000, listingType: "sale", propertyCategory: "house", location: { district: "Hodan" }, specifications: { bedrooms: 2, bathrooms: 1 }, images: ["https://images.example/transfer-archived.jpg"], agent: sourceOwner._id, accountId: source._id, status: "approved", availability: "available", archivedAt: new Date() });
  const archivedStart = await scoped("post", "/api/property-transfers", sourceOwner, source._id).set("Idempotency-Key", "transfer-archived-key-01").send({ propertyId: String(archived._id), targetAccountId: String(target._id) });
  assert.equal(archivedStart.status, 409);
});

test("Agency Admin cannot accept for the target Owner; target Owner may reject with an audit event", async () => {
  const sourceOwner = await agent("transfer-reject-source@example.com");
  const targetOwner = await agent("transfer-reject-target@example.com");
  const targetAdmin = await agent("transfer-reject-admin@example.com");
  const source = await ensurePersonalAccount(sourceOwner);
  const { account: target } = await createAgencyAccount(targetOwner, "Transfer target agency");
  await AccountMembership.create({ accountId: target._id, userId: targetAdmin._id, normalizedEmail: targetAdmin.email, role: "admin", status: "active", invitedBy: targetOwner._id, acceptedAt: new Date() });
  const property = await Property.create({ title: "Owner rejection transfer", description: "Property used to verify Owner-only transfer response.", price: 100000, listingType: "sale", propertyCategory: "house", location: { district: "Hodan" }, specifications: { bedrooms: 2, bathrooms: 1 }, images: ["https://images.example/transfer-reject.jpg"], agent: sourceOwner._id, accountId: source._id, status: "approved", availability: "available" });
  const start = await scoped("post", "/api/property-transfers", sourceOwner, source._id).set("Idempotency-Key", "transfer-reject-start-01").send({ propertyId: String(property._id), targetAccountId: String(target._id) });
  assert.equal(start.status, 201);
  const adminAttempt = await scoped("post", `/api/property-transfers/${start.body.transfer.id}/accept`, targetAdmin, target._id).send({});
  assert.equal(adminAttempt.status, 403);
  const rejection = await scoped("post", `/api/property-transfers/${start.body.transfer.id}/reject`, targetOwner, target._id).send({});
  assert.equal(rejection.status, 200);
  assert.equal(rejection.body.transfer.state, "rejected");
  assert.deepEqual(rejection.body.transfer.events.map((event) => event.type), ["initiated", "rejected"]);
  assert.equal(String((await Property.findById(property._id)).accountId), String(source._id));
});
