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

test("Admin subscription list supports validated account search and filters with backend usage context", async () => {
  const response = await request(app)
    .get("/api/admin/subscriptions?search=Export%20Agent&planCode=free&status=free&accountType=personal")
    .set("Authorization", `Bearer ${adminToken}`);
  assert.equal(response.status, 200);
  assert.equal(response.body.subscriptions.length, 1);
  const item = response.body.subscriptions[0];
  assert.equal(item.account.owner.name, "Export Agent");
  assert.equal(item.account.type, "personal");
  assert.equal(item.effectivePlan.code, "free");
  assert.equal(item.usage.listingLimit, 3);
  assert.equal(typeof item.visibility.hiddenByPlanLimit, "number");

  const invalid = await request(app)
    .get("/api/admin/subscriptions?accountType=agencyAdmin")
    .set("Authorization", `Bearer ${adminToken}`);
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.code, "VALIDATION_ERROR");
});

test("Admin subscription payment history filters, paginates, and excludes internal idempotency fields", async () => {
  await createPayment({ mockReference: "MOCK-safe-reference" });
  const response = await request(app)
    .get(`/api/admin/subscription-payments?accountId=${account._id}&provider=zaad&outcome=success&page=1&limit=5`)
    .set("Authorization", `Bearer ${adminToken}`);
  assert.equal(response.status, 200);
  assert.equal(response.body.payments.length, 1);
  assert.equal(response.body.pagination.limit, 5);
  assert.equal(response.body.payments[0].account.owner.name, "Export Agent");
  assert.equal(response.body.payments[0].mockReference, "MOCK-safe-reference");
  assert.equal(Object.hasOwn(response.body.payments[0], "requestHash"), false);
  assert.equal(Object.hasOwn(response.body.payments[0], "idempotencyKey"), false);
  assert.equal(Object.hasOwn(response.body.payments[0], "calculatedFraction"), false);
  assert.equal(Object.hasOwn(response.body.payments[0], "remainingPeriodSeconds"), false);
  assert.equal(Object.hasOwn(response.body.payments[0], "initiatedByUserId"), false);
  assert.equal((await request(app).get("/api/admin/subscription-payments?outcome=other").set("Authorization", `Bearer ${adminToken}`)).status, 400);
  assert.equal((await request(app).get("/api/admin/subscription-payments").set("Authorization", `Bearer ${agentToken}`)).status, 403);
});

test("plan catalog exposes only the server-enforced mock payment availability", async () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalFlag = process.env.MOCK_SUBSCRIPTIONS_ENABLED;
  try {
    process.env.NODE_ENV = "test";
    delete process.env.MOCK_SUBSCRIPTIONS_ENABLED;
    assert.equal((await request(app).get("/api/subscription/plans")).body.mockPaymentsEnabled, false);
    process.env.MOCK_SUBSCRIPTIONS_ENABLED = "true";
    assert.equal((await request(app).get("/api/subscription/plans")).body.mockPaymentsEnabled, true);
    process.env.NODE_ENV = "production";
    assert.equal((await request(app).get("/api/subscription/plans")).body.mockPaymentsEnabled, false);
  } finally {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalFlag === undefined) delete process.env.MOCK_SUBSCRIPTIONS_ENABLED;
    else process.env.MOCK_SUBSCRIPTIONS_ENABLED = originalFlag;
  }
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
