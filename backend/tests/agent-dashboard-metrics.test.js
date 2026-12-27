const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const { MongoMemoryReplSet } = require("mongodb-memory-server");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "hantiraad-dashboard-metrics-test-secret-2026";

const { app } = require("../server");
const User = require("../models/User");
const Property = require("../models/Property");
const AgentAccount = require("../models/AgentAccount");
const AgentSubscription = require("../models/AgentSubscription");
const AccountMembership = require("../models/AccountMembership");
const SubscriptionPayment = require("../models/SubscriptionPayment");
const PropertyTransaction = require("../models/PropertyTransaction");
const { ensurePersonalAccount } = require("../services/agentAccountService");

let mongo;

const tokenFor = (user) => jwt.sign({ id: String(user._id) }, process.env.JWT_SECRET, { expiresIn: "1h" });

const makeUser = (role = "agent") => User.create({
  name: `Dashboard ${role}`,
  email: `${role}-${new mongoose.Types.ObjectId()}@example.com`,
  phone: "+252610001111",
  password: "not-used-password-hash",
  role,
  isActive: true,
  ...(role === "agent" ? { agentApprovalStatus: "approved" } : {}),
});

const makePersonalAccount = async (user, planCode = "free") => {
  const account = await ensurePersonalAccount(user);
  const update = { planCode, status: planCode === "free" ? "free" : "active" };
  if (planCode !== "free") {
    update.periodStartAt = new Date(Date.now() - 24 * 60 * 60 * 1000);
    update.periodEndAt = new Date(Date.now() + 29 * 24 * 60 * 60 * 1000);
    update.graceEndsAt = new Date(Date.now() + 32 * 24 * 60 * 60 * 1000);
  }
  await AgentSubscription.updateOne({ accountId: account._id }, { $set: update });
  return account;
};

const makeProperty = (user, account, overrides = {}) => Property.create({
  title: "Dashboard Metrics Property",
  description: "A seeded property used to verify plan dashboard metrics safely.",
  price: 987654321,
  listingType: "sale",
  propertyCategory: "house",
  location: { district: "Hodan", landmark: "Central Road" },
  specifications: { bedrooms: 3, bathrooms: 2, areaSize: "160 sqm" },
  images: ["https://images.example/dashboard-metrics.jpg"],
  imagePublicIds: ["dashboard-metrics/property"],
  agent: user._id,
  accountId: account._id,
  status: "approved",
  availability: "available",
  ...overrides,
});

const metricsRequest = (user, accountId = null) => {
  let req = request(app)
    .get("/api/properties/agent/dashboard/metrics")
    .set("Authorization", `Bearer ${tokenFor(user)}`);
  if (accountId) req = req.set("x-agent-account-id", String(accountId));
  return req;
};

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(mongo.getUri(), { dbName: "hantiraad_agent_dashboard_metrics" });
});

after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Property.deleteMany({}),
    AgentAccount.deleteMany({}),
    AgentSubscription.deleteMany({}),
    AccountMembership.deleteMany({}),
    SubscriptionPayment.collection.deleteMany({}),
    PropertyTransaction.collection.deleteMany({}),
  ]);
});

test("Free returns all-property Sale/Rent counts and no financial fields", async () => {
  const owner = await makeUser();
  const account = await makePersonalAccount(owner, "free");
  await makeProperty(owner, account, { listingType: "sale", status: "pending" });
  await makeProperty(owner, account, { listingType: "rent", status: "approved" });
  await makeProperty(owner, account, { listingType: "sale", status: "rejected" });
  await makeProperty(owner, account, { listingType: "rent", availability: "rented" });

  const response = await metricsRequest(owner, account._id);
  assert.equal(response.status, 200);
  assert.equal(response.body.planCode, "free");
  assert.deepEqual(response.body.metrics, {
    totalProperties: 4,
    totalSaleProperties: 2,
    totalRentProperties: 2,
  });
  assert.equal(Object.hasOwn(response.body.metrics, "revenueAvailable"), false);
  assert.equal(Object.hasOwn(response.body.metrics, "totalRevenue"), false);
});

test("Pro receives exact property revenue totals without Sale/Rent breakdown", async () => {
  const owner = await makeUser();
  const account = await makePersonalAccount(owner, "pro");
  const subscription = await AgentSubscription.findOne({ accountId: account._id });
  await makeProperty(owner, account, { listingType: "sale" });
  await makeProperty(owner, account, { listingType: "rent" });
  const sale = await Property.findOne({ accountId: account._id, listingType: "sale" });
  const rent = await Property.findOne({ accountId: account._id, listingType: "rent" });
  const [salePayment, rentPayment] = await PropertyTransaction.create([
    { accountId: account._id, propertyId: sale._id, recordType: "payment", transactionType: "sale", amountCents: 10000000000000n, currency: "USD", paymentMethod: "Cash", paymentDate: "2027-01-01", status: "confirmed", recordedBy: owner._id, idempotencyKey: "dashboard-sale-payment-01", requestHash: "a".repeat(64) },
    { accountId: account._id, propertyId: rent._id, recordType: "payment", transactionType: "rent", amountCents: 2000n, currency: "USD", paymentMethod: "Cash", paymentDate: "2027-01-01", status: "confirmed", recordedBy: owner._id, idempotencyKey: "dashboard-rent-payment-01", requestHash: "b".repeat(64) },
  ]);
  await PropertyTransaction.insertMany(Array.from({ length: 900 }, (_, index) => ({
    accountId: account._id, propertyId: sale._id, recordType: "payment", transactionType: "sale",
    amountCents: 10000000000000n, currency: "USD", paymentMethod: "Cash", paymentDate: "2027-01-01",
    status: "confirmed", recordedBy: owner._id, idempotencyKey: `dashboard-bulk-payment-${index}`,
    requestHash: String(index).padStart(64, "0"),
  })));
  await PropertyTransaction.create([
    { accountId: account._id, propertyId: sale._id, recordType: "adjustment", originalPaymentId: salePayment._id, amountCents: -100n, currency: "USD", adjustmentDate: "2027-01-02", reason: "Correction", recordedBy: owner._id, idempotencyKey: "dashboard-adjustment-01", requestHash: "c".repeat(64) },
    { accountId: account._id, propertyId: sale._id, recordType: "refund", originalPaymentId: salePayment._id, amountCents: 300n, currency: "USD", paymentMethod: "Cash", refundDate: "2027-01-03", reason: "Return", recordedBy: owner._id, idempotencyKey: "dashboard-refund-01", requestHash: "d".repeat(64) },
    { accountId: account._id, propertyId: rent._id, recordType: "adjustment", originalPaymentId: rentPayment._id, amountCents: 100n, currency: "USD", adjustmentDate: "2027-01-02", reason: "Correction", recordedBy: owner._id, idempotencyKey: "dashboard-adjustment-02", requestHash: "e".repeat(64) },
  ]);
  await SubscriptionPayment.create({
    accountId: account._id,
    subscriptionId: subscription._id,
    initiatedByUserId: owner._id,
    provider: "zaad",
    outcome: "success",
    action: "purchase",
    amountCents: 1000,
    sourcePlanCode: "free",
    sourcePlanVersion: 1,
    sourceMonthlyPriceCents: 0,
    targetPlanCode: "pro",
    targetPlanVersion: 1,
    targetMonthlyPriceCents: 1000,
    idempotencyKey: "dashboard-payment-test-001",
    requestHash: "a".repeat(64),
    mockReference: "mock-dashboard-payment",
  });

  const response = await metricsRequest(owner, account._id);
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.metrics, { totalProperties: 2, grossPaymentsCents: "9010000000002000", adjustmentsCents: "0", refundsCents: "300", netRevenueCents: "9010000000001700" });
  assert.equal(Object.hasOwn(response.body.metrics, "totalSaleProperties"), false);
  assert.equal(Object.hasOwn(response.body.metrics, "totalRentProperties"), false);
  assert.equal(Object.hasOwn(response.body.metrics, "totalRevenue"), false);
});

test("Agency Owner receives revenue breakdown while Agency Member receives no financial fields", async () => {
  const owner = await makeUser();
  const member = await makeUser();
  const account = await AgentAccount.create({ type: "agency", ownerUserId: owner._id, name: "Metric Agency" });
  const periodStartAt = new Date(Date.now() - 24 * 60 * 60 * 1000);
  await AgentSubscription.create({
    accountId: account._id,
    planCode: "agency",
    planVersion: 1,
    status: "active",
    periodStartAt,
    periodEndAt: new Date(Date.now() + 29 * 24 * 60 * 60 * 1000),
    graceEndsAt: new Date(Date.now() + 32 * 24 * 60 * 60 * 1000),
  });
  await AccountMembership.create([
    { accountId: account._id, userId: owner._id, normalizedEmail: owner.email, role: "owner", status: "active", invitedBy: owner._id, acceptedAt: new Date() },
    { accountId: account._id, userId: member._id, normalizedEmail: member.email, role: "member", status: "active", invitedBy: owner._id, acceptedAt: new Date() },
  ]);
  const sale = await makeProperty(owner, account, { listingType: "sale", status: "pending" });
  const archivedRent = await makeProperty(member, account, { listingType: "rent", status: "rejected", archivedAt: new Date() });
  const rent = await makeProperty(owner, account, { listingType: "rent", availability: "rented" });
  const [salePayment, rentPayment] = await PropertyTransaction.create([
    { accountId: account._id, propertyId: sale._id, recordType: "payment", transactionType: "sale", amountCents: 10000n, currency: "USD", paymentMethod: "Cash", paymentDate: "2027-01-01", status: "confirmed", recordedBy: owner._id, idempotencyKey: "agency-sale-payment-01", requestHash: "1".repeat(64) },
    { accountId: account._id, propertyId: archivedRent._id, recordType: "payment", transactionType: "rent", amountCents: 2000n, currency: "USD", paymentMethod: "Cash", paymentDate: "2027-01-01", status: "confirmed", recordedBy: owner._id, idempotencyKey: "agency-rent-payment-01", requestHash: "2".repeat(64) },
  ]);
  await PropertyTransaction.create([
    { accountId: account._id, propertyId: sale._id, recordType: "adjustment", originalPaymentId: salePayment._id, amountCents: -100n, currency: "USD", adjustmentDate: "2027-01-02", reason: "Correction", recordedBy: owner._id, idempotencyKey: "agency-adjustment-01", requestHash: "3".repeat(64) },
    { accountId: account._id, propertyId: sale._id, recordType: "refund", originalPaymentId: salePayment._id, amountCents: 300n, currency: "USD", paymentMethod: "Cash", refundDate: "2027-01-03", reason: "Return", recordedBy: owner._id, idempotencyKey: "agency-refund-01", requestHash: "4".repeat(64) },
    { accountId: account._id, propertyId: archivedRent._id, recordType: "adjustment", originalPaymentId: rentPayment._id, amountCents: 100n, currency: "USD", adjustmentDate: "2027-01-02", reason: "Correction", recordedBy: owner._id, idempotencyKey: "agency-adjustment-02", requestHash: "5".repeat(64) },
  ]);

  const expected = {
    totalProperties: 2,
    totalSaleProperties: 1,
    totalRentProperties: 1,
  };
  const ownerResponse = await metricsRequest(owner, account._id);
  const memberResponse = await metricsRequest(member, account._id);
  assert.equal(ownerResponse.status, 200);
  assert.equal(memberResponse.status, 200);
  assert.deepEqual(memberResponse.body.metrics, expected);
  assert.deepEqual(ownerResponse.body.metrics, {
    ...expected,
    grossPaymentsCents: "12000", adjustmentsCents: "0", refundsCents: "300", netRevenueCents: "11700",
    saleRevenue: { grossPaymentsCents: "10000", adjustmentsCents: "-100", refundsCents: "300", netRevenueCents: "9600" },
    rentRevenue: { grossPaymentsCents: "2000", adjustmentsCents: "100", refundsCents: "0", netRevenueCents: "2100" },
  });
  assert.equal(Object.keys(memberResponse.body.metrics).some((key) => /Revenue|Payments|adjustments|refunds/i.test(key)), false);
});

test("account ID substitution is denied and authorized metrics include only the selected account", async () => {
  const firstOwner = await makeUser();
  const secondOwner = await makeUser();
  const firstAccount = await makePersonalAccount(firstOwner, "pro");
  const secondAccount = await makePersonalAccount(secondOwner, "pro");
  const firstProperty = await makeProperty(firstOwner, firstAccount, { listingType: "sale" });
  const secondProperty = await makeProperty(secondOwner, secondAccount, { listingType: "rent" });
  await PropertyTransaction.create([
    { accountId: firstAccount._id, propertyId: firstProperty._id, recordType: "payment", transactionType: "sale", amountCents: 111n, currency: "USD", paymentMethod: "Cash", paymentDate: "2027-01-01", status: "confirmed", recordedBy: firstOwner._id, idempotencyKey: "tenant-first-payment-01", requestHash: "a".repeat(64) },
    { accountId: secondAccount._id, propertyId: secondProperty._id, recordType: "payment", transactionType: "rent", amountCents: 999n, currency: "USD", paymentMethod: "Cash", paymentDate: "2027-01-01", status: "confirmed", recordedBy: secondOwner._id, idempotencyKey: "tenant-second-payment-01", requestHash: "b".repeat(64) },
  ]);

  const denied = await metricsRequest(firstOwner, secondAccount._id);
  assert.equal(denied.status, 403);
  assert.equal(denied.body.code, "ACCOUNT_FORBIDDEN");
  const ownMetrics = await metricsRequest(firstOwner, firstAccount._id);
  assert.deepEqual(ownMetrics.body.metrics, {
    totalProperties: 1,
    grossPaymentsCents: "111",
    adjustmentsCents: "0",
    refundsCents: "0",
    netRevenueCents: "111",
  });
});

test("unknown effective plan fails closed without returning metrics", async () => {
  const owner = await makeUser();
  const account = await makePersonalAccount(owner, "pro");
  await AgentSubscription.collection.updateOne({ accountId: account._id }, { $set: { planCode: "unknown-tier" } });

  const response = await metricsRequest(owner, account._id);
  assert.equal(response.status, 503);
  assert.equal(response.body.code, "PLAN_ENTITLEMENT_UNAVAILABLE");
  assert.equal(Object.hasOwn(response.body, "metrics"), false);
});

test("non-Agent roles cannot access account dashboard metrics", async () => {
  const customer = await makeUser("user");
  const admin = await makeUser("admin");
  assert.equal((await metricsRequest(customer)).status, 403);
  assert.equal((await metricsRequest(admin)).status, 403);
});
