const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const AgentAccount = require("../models/AgentAccount");
const AgentSubscription = require("../models/AgentSubscription");
const SubscriptionPayment = require("../models/SubscriptionPayment");
const User = require("../models/User");
const { reconcileExpiredSubscriptions } = require("../services/subscriptionExpiryWorker");
const entitlementService = require("../services/entitlementService");

let mongo;
let account;
let user;
before(async () => { mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } }); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Promise.all([User.deleteMany({}), AgentAccount.deleteMany({}), AgentSubscription.deleteMany({}), SubscriptionPayment.collection.deleteMany({})]); const created = await User.create({ name: "Expiry Agent", email: "expiry@example.com", phone: "+252610000401", password: "hash", role: "agent", isActive: true, agentApprovalStatus: "approved" }); user = created; account = await AgentAccount.create({ type: "personal", ownerUserId: user._id }); });

test("delayed expiry worker cannot downgrade a renewed paid period", async () => {
  const now = new Date("2026-04-01T00:00:00Z");
  const subscription = await AgentSubscription.create({ accountId: account._id, planCode: "pro", planVersion: 1, status: "active", periodStartAt: new Date("2026-03-01T00:00:00Z"), periodEndAt: new Date("2026-05-01T00:00:00Z"), graceEndsAt: new Date("2026-05-04T00:00:00Z"), billingAnchorDay: 1, version: 8 });
  const result = await reconcileExpiredSubscriptions(now);
  assert.equal(result.expired, 0);
  assert.equal((await AgentSubscription.findById(subscription._id)).planCode, "pro");
});

test("paid scheduled downgrade activates at period end and receives exactly 72 hours grace", async () => {
  const end = new Date("2026-04-01T00:00:00Z");
  const nextEnd = new Date("2026-05-01T00:00:00Z");
  const subscription = await AgentSubscription.create({ accountId: account._id, planCode: "agency", planVersion: 1, status: "active", periodStartAt: new Date("2026-03-01T00:00:00Z"), periodEndAt: end, graceEndsAt: new Date("2026-04-04T00:00:00Z"), billingAnchorDay: 1, scheduledPlanCode: "pro", scheduledPeriodStartAt: end, scheduledPeriodEndAt: nextEnd, version: 2 });
  const payment = await SubscriptionPayment.create({ accountId: account._id, subscriptionId: subscription._id, initiatedByUserId: user._id, provider: "zaad", outcome: "success", mode: "MOCK/DEMO", action: "scheduled_downgrade", amountCents: 1000, currency: "USD", sourcePlanCode: "agency", sourcePlanVersion: 1, sourceMonthlyPriceCents: 2500, targetPlanCode: "pro", targetPlanVersion: 1, targetMonthlyPriceCents: 1000, idempotencyKey: "scheduled-downgrade-test-1", requestHash: "a".repeat(64), periodStartAt: end, periodEndAt: nextEnd, mockReference: "MOCK-test" });
  await AgentSubscription.updateOne({ _id: subscription._id }, { $set: { scheduledPaymentId: payment._id } });
  const result = await reconcileExpiredSubscriptions(end);
  const updated = await AgentSubscription.findById(subscription._id);
  assert.equal(result.activated, 1);
  assert.equal(updated.planCode, "pro");
  assert.equal(updated.periodStartAt.getTime(), end.getTime());
  assert.equal(updated.graceEndsAt.getTime(), nextEnd.getTime() + 72 * 3600000);
  const { getCredits } = require("../services/subscriptionService");
  assert.equal((await getCredits(account._id, { planCode: "pro", periodStartAt: end, periodEndAt: nextEnd })).balance, 2);
});

test("expiry worker activates scheduled plans and expires grace periods with sanitizeFilter enabled", async () => {
  const now = new Date("2026-08-01T00:00:00Z");
  const nextEnd = new Date("2026-09-01T00:00:00Z");
  const scheduled = await AgentSubscription.create({ accountId: account._id, planCode: "agency", planVersion: 1, status: "active", periodStartAt: new Date("2026-07-01T00:00:00Z"), periodEndAt: now, graceEndsAt: new Date("2026-08-04T00:00:00Z"), billingAnchorDay: 1, scheduledPlanCode: "pro", scheduledPeriodStartAt: now, scheduledPeriodEndAt: nextEnd, version: 2 });
  const payment = await SubscriptionPayment.create({ accountId: account._id, subscriptionId: scheduled._id, initiatedByUserId: user._id, provider: "zaad", outcome: "success", mode: "MOCK/DEMO", action: "scheduled_downgrade", amountCents: 1000, currency: "USD", sourcePlanCode: "agency", sourcePlanVersion: 1, sourceMonthlyPriceCents: 2500, targetPlanCode: "pro", targetPlanVersion: 1, targetMonthlyPriceCents: 1000, idempotencyKey: "sanitize-expiry-scheduled", requestHash: "c".repeat(64), periodStartAt: now, periodEndAt: nextEnd, mockReference: "MOCK-sanitize-expiry" });
  await AgentSubscription.updateOne({ _id: scheduled._id }, { $set: { scheduledPaymentId: payment._id } });

  const graceOwner = await User.create({ name: "Grace Expiry Agent", email: "grace-expiry@example.com", phone: "+252610000402", password: "hash", role: "agent", isActive: true, agentApprovalStatus: "approved" });
  const graceAccount = await AgentAccount.create({ type: "personal", ownerUserId: graceOwner._id });
  const graceEnd = new Date("2026-07-01T00:00:00Z");
  const grace = await AgentSubscription.create({ accountId: graceAccount._id, planCode: "pro", planVersion: 1, status: "active", periodStartAt: new Date("2026-06-01T00:00:00Z"), periodEndAt: graceEnd, graceEndsAt: now, billingAnchorDay: 1, version: 5 });

  const previousSanitizeFilter = mongoose.get("sanitizeFilter");
  let result;
  mongoose.set("sanitizeFilter", true);
  try {
    result = await reconcileExpiredSubscriptions(now);
  } finally {
    mongoose.set("sanitizeFilter", previousSanitizeFilter ?? false);
  }

  assert.equal(result.activated, 1);
  assert.equal(result.expired, 1);
  const activated = await AgentSubscription.findById(scheduled._id);
  assert.equal(activated.planCode, "pro");
  assert.equal(activated.periodEndAt.getTime(), nextEnd.getTime());
  const expired = await AgentSubscription.findById(grace._id);
  assert.equal(expired.planCode, "free");
  assert.equal(expired.status, "expired");
});

test("concurrent scheduled period activation grants allowance once", async () => {
  const end = new Date("2026-06-01T00:00:00Z");
  const nextEnd = new Date("2026-07-01T00:00:00Z");
  const subscription = await AgentSubscription.create({ accountId: account._id, planCode: "agency", planVersion: 1, status: "active", periodStartAt: new Date("2026-05-01T00:00:00Z"), periodEndAt: end, graceEndsAt: new Date("2026-06-04T00:00:00Z"), billingAnchorDay: 1, scheduledPlanCode: "pro", scheduledPeriodStartAt: end, scheduledPeriodEndAt: nextEnd, version: 2 });
  const payment = await SubscriptionPayment.create({ accountId: account._id, subscriptionId: subscription._id, initiatedByUserId: user._id, provider: "edahab", outcome: "success", mode: "MOCK/DEMO", action: "scheduled_downgrade", amountCents: 1000, currency: "USD", sourcePlanCode: "agency", sourcePlanVersion: 1, sourceMonthlyPriceCents: 2500, targetPlanCode: "pro", targetPlanVersion: 1, targetMonthlyPriceCents: 1000, idempotencyKey: "scheduled-concurrent-01", requestHash: "b".repeat(64), periodStartAt: end, periodEndAt: nextEnd, mockReference: "MOCK-concurrent" });
  await AgentSubscription.updateOne({ _id: subscription._id }, { $set: { scheduledPaymentId: payment._id } });
  const outcomes = await Promise.all([reconcileExpiredSubscriptions(end), reconcileExpiredSubscriptions(end)]);
  assert.equal(outcomes.reduce((sum, item) => sum + item.activated, 0), 1);
  const grants = await require("../models/FeaturedCreditLedger").find({ accountId: account._id, periodStartAt: end, eventType: "grant" });
  assert.equal(grants.length, 1);
  assert.equal(grants[0].delta, 2);
});

test("expiry occurs at the exact end of the 72-hour grace boundary", async () => {
  const periodEnd = new Date("2026-01-01T00:00:00Z");
  await AgentSubscription.create({ accountId: account._id, planCode: "pro", planVersion: 1, status: "active", periodStartAt: new Date("2025-12-01T00:00:00Z"), periodEndAt: periodEnd, graceEndsAt: new Date(periodEnd.getTime() + 72 * 3600000), billingAnchorDay: 1, version: 1 });
  const result = await reconcileExpiredSubscriptions(new Date(periodEnd.getTime() + 72 * 3600000));
  assert.equal(result.expired, 1);
  const subscription = await AgentSubscription.findOne({ accountId: account._id });
  assert.equal(subscription.planCode, "free");
  assert.equal(subscription.status, "expired");
});

test("grace expiry rolls back when visibility reconciliation fails and retries successfully", async () => {
  const periodEnd = new Date("2026-01-01T00:00:00Z");
  const now = new Date(periodEnd.getTime() + 72 * 3600000);
  const subscription = await AgentSubscription.create({ accountId: account._id, planCode: "pro", planVersion: 1, status: "active", periodStartAt: new Date("2025-12-01T00:00:00Z"), periodEndAt: periodEnd, graceEndsAt: now, billingAnchorDay: 1, version: 4 });
  const { getPlan } = require("../config/subscriptionPlans");
  const freeQuota = getPlan("free").activeListings;
  const properties = await require("../models/Property").create(Array.from({ length: freeQuota + 2 }, (_, index) => ({
    title: `Grace Retry Property ${index + 1}`,
    description: "Property remains active while paid grace entitlements are in effect.",
    price: 75000,
    listingType: "sale",
    propertyCategory: "house",
    location: { district: "Hodan", landmark: "Retry Test" },
    specifications: { bedrooms: 2, bathrooms: 1, areaSize: "100 sqm" },
    images: [`https://images.example/grace-retry-${index + 1}.jpg`],
    agent: user._id,
    accountId: account._id,
    status: "approved",
    availability: "available",
    createdAt: new Date(2025, 11, 1, 0, 0, index),
  })));
  const propertyIds = properties.map((property) => property._id);
  const allInitiallyVisible = await require("../models/Property").countDocuments({ _id: { $in: propertyIds }, entitlementVisibility: { $ne: "hidden" } });
  assert.equal(allInitiallyVisible, freeQuota + 2);

  const originalReconcile = entitlementService.reconcileAccountVisibility;
  let failedCallOptions;
  entitlementService.reconcileAccountVisibility = async (accountId, options) => {
    failedCallOptions = options;
    throw new Error("simulated visibility reconciliation failure");
  };
  try {
    await assert.rejects(reconcileExpiredSubscriptions(now), /simulated visibility reconciliation failure/);
  } finally {
    entitlementService.reconcileAccountVisibility = originalReconcile;
  }

  assert.ok(failedCallOptions?.session, "reconciliation receives the transaction session");
  const rolledBack = await AgentSubscription.findById(subscription._id);
  assert.equal(rolledBack.planCode, "pro");
  assert.equal(rolledBack.status, "active");
  assert.equal(rolledBack.version, 4);
  assert.equal(await require("../models/Property").countDocuments({ _id: { $in: propertyIds }, entitlementVisibility: { $ne: "hidden" } }), freeQuota + 2);

  const retry = await reconcileExpiredSubscriptions(now);
  const expired = await AgentSubscription.findById(subscription._id);
  assert.equal(retry.expired, 1);
  assert.equal(expired.planCode, "free");
  assert.equal(expired.status, "expired");
  assert.equal(expired.version, 5);
  const orderedProperties = await require("../models/Property").find({ _id: { $in: propertyIds } }).sort({ createdAt: 1, _id: 1 }).lean();
  assert.deepEqual(orderedProperties.slice(0, freeQuota).map((property) => property.entitlementVisibility), Array(freeQuota).fill("visible"));
  assert.deepEqual(orderedProperties.slice(freeQuota).map((property) => property.entitlementVisibility), ["hidden", "hidden"]);
});
