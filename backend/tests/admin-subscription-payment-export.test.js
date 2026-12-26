const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const { MongoMemoryServer } = require("mongodb-memory-server");
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "hantiraad-admin-payment-export-test-secret";
const { app } = require("../server");
const User = require("../models/User");
const AgentAccount = require("../models/AgentAccount");
const AgentSubscription = require("../models/AgentSubscription");
const SubscriptionPayment = require("../models/SubscriptionPayment");

let mongo;
let admin;
let agent;
let account;
let adminToken;
let agentToken;
before(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await Promise.all([User.deleteMany({}), AgentAccount.deleteMany({}), AgentSubscription.deleteMany({}), SubscriptionPayment.collection.deleteMany({})]);
  admin = await User.create({ name: "Export Admin", email: "export-admin@example.com", phone: "+252610000501", password: "hash", role: "admin", isActive: true });
  agent = await User.create({ name: "Export Agent", email: "export-agent@example.com", phone: "+252610000502", password: "hash", role: "agent", isActive: true, agentApprovalStatus: "approved" });
  account = await AgentAccount.create({ type: "personal", ownerUserId: agent._id });
  await AgentSubscription.create({ accountId: account._id, planCode: "free", planVersion: 1, status: "free" });
  adminToken = jwt.sign({ id: String(admin._id) }, process.env.JWT_SECRET);
  agentToken = jwt.sign({ id: String(agent._id) }, process.env.JWT_SECRET);
});

const createPayment = (overrides = {}) => SubscriptionPayment.create({
  accountId: account._id,
  subscriptionId: new mongoose.Types.ObjectId(),
  initiatedByUserId: agent._id,
  provider: "zaad",
  outcome: "success",
  mode: "MOCK/DEMO",
  action: "purchase",
  amountCents: 1000,
  currency: "USD",
  sourcePlanCode: "free",
  sourcePlanVersion: 1,
  sourceMonthlyPriceCents: 0,
  targetPlanCode: "pro",
  targetPlanVersion: 1,
  targetMonthlyPriceCents: 1000,
  idempotencyKey: `export-payment-${new mongoose.Types.ObjectId()}`,
  requestHash: "c".repeat(64),
  mockReference: "MOCK-export",
  ...overrides,
});

test("Admin subscription payment export is authorization protected and emits bounded CSV headers", async () => {
  assert.equal((await request(app).get("/api/admin/subscription-payments/export")).status, 401);
  assert.equal((await request(app).get("/api/admin/subscription-payments/export").set("Authorization", `Bearer ${agentToken}`)).status, 403);
  await createPayment();
  const response = await request(app).get("/api/admin/subscription-payments/export?provider=zaad&outcome=success&accountId=" + account._id).set("Authorization", `Bearer ${adminToken}`);
  assert.equal(response.status, 200);
  assert.match(response.headers["content-type"], /text\/csv; charset=utf-8/);
  assert.match(response.headers["content-disposition"], /hantiraad-subscription-payments\.csv/);
  assert.match(response.text, /MOCK\/DEMO/);
  assert.doesNotMatch(response.text, /requestHash|initiatedByUserId|password/);
});

test("empty subscription payment export contains headers only", async () => {
  const response = await request(app).get("/api/admin/subscription-payments/export").set("Authorization", `Bearer ${adminToken}`);
  assert.equal(response.status, 200);
  const lines = response.text.replace(/^\uFEFF/, "").split("\n");
  assert.equal(lines.length, 1);
  assert.match(lines[0], /Created At/);
});

test("subscription payment CSV escapes quotes and neutralizes spreadsheet formulas", async () => {
  await createPayment({ mockReference: '=HYPERLINK("https://example.invalid","open")' });
  const response = await request(app).get("/api/admin/subscription-payments/export").set("Authorization", `Bearer ${adminToken}`);
  assert.equal(response.status, 200);
  assert.match(response.text, /'=HYPERLINK\(""https:\/\/example\.invalid"",""open""\)"/);
});

test("subscription payment export validates supported filters and rejects more than 10,000 rows", async () => {
  const invalid = await request(app).get("/api/admin/subscription-payments/export?provider=unknown").set("Authorization", `Bearer ${adminToken}`);
  assert.equal(invalid.status, 400);
  const docs = Array.from({ length: 10001 }, (_, index) => ({
    accountId: account._id,
    subscriptionId: new mongoose.Types.ObjectId(),
    initiatedByUserId: agent._id,
    provider: "edahab",
    outcome: "failed",
    mode: "MOCK/DEMO",
    action: "purchase",
    amountCents: 1000,
    currency: "USD",
    sourcePlanCode: "free",
    sourcePlanVersion: 1,
    sourceMonthlyPriceCents: 0,
    targetPlanCode: "pro",
    targetPlanVersion: 1,
    targetMonthlyPriceCents: 1000,
    idempotencyKey: `limit-export-${String(index).padStart(5, "0")}`,
    requestHash: String(index).padStart(64, "0"),
    mockReference: `MOCK-${index}`,
    createdAt: new Date(Date.now() - index),
    updatedAt: new Date(Date.now() - index),
  }));
  await SubscriptionPayment.collection.insertMany(docs, { ordered: true });
  const response = await request(app).get("/api/admin/subscription-payments/export?outcome=failed").set("Authorization", `Bearer ${adminToken}`);
  assert.equal(response.status, 413);
  assert.equal(response.body.code, "EXPORT_LIMIT_EXCEEDED");
});
