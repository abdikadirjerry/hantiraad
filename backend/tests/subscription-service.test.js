const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const User = require("../models/User");
const AgentAccount = require("../models/AgentAccount");
const AgentSubscription = require("../models/AgentSubscription");
const SubscriptionPayment = require("../models/SubscriptionPayment");
const FeaturedCreditLedger = require("../models/FeaturedCreditLedger");
const Property = require("../models/Property");
const { processMockPayment, getCredits, grantPeriodCredits, cancelRenewal, scheduleFreeDowngrade, SubscriptionError } = require("../services/subscriptionService");
const { resolveEffectivePlan } = require("../utils/subscriptionBilling");
const { assertMockPaymentEnabled } = require("../config/mockPaymentPolicy");

let mongo;
let actor;
let account;
let subscription;

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(mongo.getUri());
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await Promise.all([User.deleteMany({}), AgentAccount.deleteMany({}), AgentSubscription.deleteMany({}), Property.deleteMany({})]);
  await Promise.all([SubscriptionPayment.collection.deleteMany({}), FeaturedCreditLedger.collection.deleteMany({})]);
  actor = await User.create({ name: "Billing Agent", email: "billing@example.com", phone: "+252610000003", password: "hash", role: "agent", isActive: true, agentApprovalStatus: "approved" });
  account = await AgentAccount.create({ type: "personal", ownerUserId: actor._id });
  subscription = await AgentSubscription.create({ accountId: account._id, planCode: "free", planVersion: 1, status: "free" });
});

const context = () => ({ account, role: "owner", subscription });
const pay = (overrides = {}) => processMockPayment({ accountContext: context(), provider: "zaad", targetPlanCode: "pro", outcome: "success", idempotencyKey: "request-0001", userId: actor._id, now: new Date("2026-01-15T12:00:00.000Z"), ...overrides });

test("successful Free purchase snapshots MOCK/DEMO price and grants credits once on replay", async () => {
  const first = await pay();
  assert.equal(first.payment.amountCents, 1000);
  assert.equal(first.payment.mode, "MOCK/DEMO");
  assert.equal(first.payment.targetMonthlyPriceCents, 1000);
  assert.equal(first.replayed, false);
  const second = await pay();
  assert.equal(second.replayed, true);
  assert.equal(await SubscriptionPayment.countDocuments({}), 1);
  assert.equal(await FeaturedCreditLedger.countDocuments({}), 1);
  assert.equal((await getCredits(account._id, resolveEffectivePlan(await AgentSubscription.findOne({ accountId: account._id }), new Date("2026-01-16T00:00:00Z")))).balance, 2);
});

test("idempotency key with a different request conflicts", async () => {
  await pay();
  await assert.rejects(pay({ outcome: "failed" }), (error) => error instanceof SubscriptionError && error.code === "IDEMPOTENCY_CONFLICT");
});

test("concurrent retries of the same payment return one immutable payment and one grant", async () => {
  const results = await Promise.all([pay({ idempotencyKey: "parallel-idempotency-001" }), pay({ idempotencyKey: "parallel-idempotency-001" })]);
  assert.equal(results.length, 2);
  assert.ok(results.some((result) => result.replayed));
  assert.equal(await SubscriptionPayment.countDocuments({ idempotencyKey: "parallel-idempotency-001" }), 1);
  assert.equal(await FeaturedCreditLedger.countDocuments({ accountId: account._id, eventType: "grant" }), 1);
});

test("failed and cancelled outcomes preserve subscription and do not grant credits", async () => {
  const beforeSnapshot = (await AgentSubscription.findById(subscription._id)).toObject();
  for (const outcome of ["failed", "cancelled"]) {
    await pay({ outcome, idempotencyKey: `request-${outcome}` });
  }
  const afterSnapshot = (await AgentSubscription.findById(subscription._id)).toObject();
  assert.equal(afterSnapshot.planCode, beforeSnapshot.planCode);
  assert.equal(afterSnapshot.version, beforeSnapshot.version);
  assert.equal(await FeaturedCreditLedger.countDocuments({}), 0);
});

test("Pro to Agency upgrade charges exact half-period difference and grants only three additional credits", async () => {
  const start = new Date("2026-01-01T00:00:00.000Z");
  const end = new Date("2026-02-01T00:00:00.000Z");
  subscription = await AgentSubscription.findByIdAndUpdate(subscription._id, { planCode: "pro", status: "active", periodStartAt: start, periodEndAt: end, graceEndsAt: new Date("2026-02-04T00:00:00Z"), billingAnchorDay: 1, version: 3 }, { returnDocument: "after" });
  await FeaturedCreditLedger.create({ accountId: account._id, periodStartAt: start, periodEndAt: end, eventType: "grant", delta: 2, paymentId: new mongoose.Types.ObjectId(), actorUserId: actor._id, idempotencyKey: "seed-grant-pro-0001", reason: "test" });
  const now = new Date("2026-01-16T12:00:00.000Z");
  const result = await pay({ targetPlanCode: "agency", idempotencyKey: "upgrade-agency-0001", now });
  assert.equal(result.payment.amountCents, 750);
  assert.equal(result.payment.periodEndAt.getTime(), end.getTime());
  assert.equal(result.payment.totalPeriodMilliseconds, end.getTime() - start.getTime());
  const grants = await FeaturedCreditLedger.find({ accountId: account._id, eventType: { $in: ["grant", "upgrade_grant"] } });
  assert.equal(grants.reduce((sum, row) => sum + row.delta, 0), 5);
  assert.equal(grants.find((row) => row.eventType === "upgrade_grant").delta, 3);
});

test("same-tier renewal during grace starts at payment timestamp and failed attempt remains Free", async () => {
  const start = new Date("2025-12-01T05:00:00.000Z");
  const end = new Date("2026-01-01T05:00:00.000Z");
  subscription = await AgentSubscription.findByIdAndUpdate(subscription._id, { planCode: "pro", status: "expired", periodStartAt: start, periodEndAt: end, graceEndsAt: new Date(end.getTime() + 72 * 3600000), billingAnchorDay: 1 }, { returnDocument: "after" });
  const now = new Date(end.getTime() + 73 * 3600000);
  const failed = await pay({ outcome: "failed", idempotencyKey: "grace-failed-0001", now });
  assert.equal(failed.payment.amountCents, 1000);
  assert.equal((await AgentSubscription.findById(subscription._id)).planCode, "pro");
  const effectiveFree = resolveEffectivePlan(await AgentSubscription.findById(subscription._id), now);
  assert.equal(effectiveFree.planCode, "free");
  subscription = await AgentSubscription.findById(subscription._id);
  const success = await pay({ idempotencyKey: "grace-renew-0001", now });
  assert.equal(success.payment.periodStartAt.getTime(), now.getTime());
  assert.equal((await AgentSubscription.findById(subscription._id)).periodStartAt.getTime(), now.getTime());
});

test("paid-tier downgrade needs successful payment and cancellation clears its schedule", async () => {
  const start = new Date(Date.now() - 10 * 86400000);
  const end = new Date(Date.now() + 20 * 86400000);
  subscription = await AgentSubscription.findByIdAndUpdate(subscription._id, { planCode: "agency", status: "active", periodStartAt: start, periodEndAt: end, graceEndsAt: new Date(end.getTime() + 72 * 3600000), billingAnchorDay: start.getUTCDate(), version: 5 }, { returnDocument: "after" });
  const failed = await pay({ targetPlanCode: "pro", outcome: "failed", idempotencyKey: "downgrade-failed-0001" });
  assert.equal(failed.payment.action, "scheduled_downgrade");
  assert.equal((await AgentSubscription.findById(subscription._id)).scheduledPlanCode, null);
  subscription = await AgentSubscription.findById(subscription._id);
  const paid = await pay({ targetPlanCode: "pro", idempotencyKey: "downgrade-success-001", outcome: "success" });
  assert.equal(paid.payment.periodStartAt.getTime(), end.getTime());
  subscription = await AgentSubscription.findById(subscription._id);
  assert.equal(subscription.scheduledPlanCode, "pro");
  const cancelled = await cancelRenewal(context());
  assert.equal(cancelled.cancelAtPeriodEnd, true);
  assert.equal(cancelled.scheduledPlanCode, null);
  assert.equal(resolveEffectivePlan(cancelled, end).planCode, "agency");
});

test("mock payments fail closed without the flag and reject production even with it", () => {
  assert.throws(() => assertMockPaymentEnabled({ NODE_ENV: "test" }), (error) => error.code === "MOCK_PAYMENTS_DISABLED");
  assert.throws(() => assertMockPaymentEnabled({ NODE_ENV: "production", MOCK_SUBSCRIPTIONS_ENABLED: "true" }), (error) => error.code === "MOCK_PAYMENTS_PRODUCTION_DISABLED");
  assert.equal(assertMockPaymentEnabled({ NODE_ENV: "test", MOCK_SUBSCRIPTIONS_ENABLED: "true" }), true);
});

test("concurrent distinct payment keys cannot apply against the same subscription version twice", async () => {
  const staleContext = context();
  const now = new Date("2026-01-15T12:00:00.000Z");
  const requests = ["parallel-payment-1", "parallel-payment-2"].map((idempotencyKey) => processMockPayment({ accountContext: staleContext, provider: "edahab", targetPlanCode: "pro", outcome: "success", idempotencyKey, userId: actor._id, now }));
  const outcomes = await Promise.allSettled(requests);
  assert.equal(outcomes.filter((result) => result.status === "fulfilled").length, 1, JSON.stringify(outcomes.map((result) => result.status === "rejected" ? { message: result.reason.message, code: result.reason.code } : { ok: true })));
  assert.equal(await SubscriptionPayment.countDocuments({ outcome: "success" }), 1);
  assert.equal(await FeaturedCreditLedger.countDocuments({ eventType: "grant" }), 1);
});

test("concurrent featured-credit consumption cannot overspend the period allowance", async () => {
  const start = new Date(Date.now() - 86400000);
  const end = new Date(Date.now() + 30 * 86400000);
  subscription = await AgentSubscription.findByIdAndUpdate(subscription._id, { planCode: "pro", status: "active", periodStartAt: start, periodEndAt: end, graceEndsAt: new Date("2026-02-04T00:00:00Z"), billingAnchorDay: 1, version: 4 }, { returnDocument: "after" });
  await FeaturedCreditLedger.create({ accountId: account._id, periodStartAt: start, periodEndAt: end, eventType: "grant", delta: 1, paymentId: new mongoose.Types.ObjectId(), actorUserId: actor._id, idempotencyKey: "single-credit-grant-001", reason: "test allowance" });
  const makeProperty = (index) => Property.create({ title: `Featured property ${index}`, description: "A detailed approved property for atomic featured credit consumption test.", price: 75000, listingType: "sale", propertyCategory: "house", location: { district: "Hodan", landmark: "Road" }, specifications: { bedrooms: 2, bathrooms: 1, areaSize: "100 sqm" }, images: ["https://example.com/feature.jpg"], imagePublicIds: [`feature/${index}`], agent: actor._id, accountId: account._id, status: "approved", availability: "available" });
  const properties = await Promise.all([makeProperty(1), makeProperty(2)]);
  const { consumeFeaturedCredit } = require("../services/subscriptionService");
  const outcomes = await Promise.allSettled(properties.map((property, index) => consumeFeaturedCredit({ context: context(), propertyId: property._id, idempotencyKey: `consume-credit-${index}-001`, actorUserId: actor._id })));
  assert.equal(outcomes.filter((result) => result.status === "fulfilled").length, 1, JSON.stringify(outcomes.map((result) => result.status === "rejected" ? { message: result.reason.message, code: result.reason.code } : { ok: true })));
  assert.equal(await FeaturedCreditLedger.countDocuments({ eventType: "consume" }), 1);
  assert.equal(await Property.countDocuments({ accountId: account._id, isFeatured: true }), 1);
});

test("Agency to Pro downgrade grants no future credits; cancellation then Agency renewal grants five", async () => {
  const start = new Date("2026-01-01T00:00:00Z");
  const end = new Date("2026-02-01T00:00:00Z");
  subscription = await AgentSubscription.findByIdAndUpdate(subscription._id, { planCode: "agency", status: "active", periodStartAt: start, periodEndAt: end, graceEndsAt: new Date(end.getTime() + 72 * 3600000), billingAnchorDay: 1, version: 4 }, { returnDocument: "after" });
  const scheduled = await pay({ targetPlanCode: "pro", idempotencyKey: "pro-scheduled-downgrade-001", now: new Date("2026-01-15T00:00:00Z") });
  assert.equal(scheduled.payment.action, "scheduled_downgrade");
  assert.equal(await FeaturedCreditLedger.countDocuments({ accountId: account._id, periodStartAt: end }), 0);
  subscription = await AgentSubscription.findById(subscription._id);
  const cancelled = await cancelRenewal(context(), new Date("2026-01-15T00:00:00Z"));
  assert.equal(cancelled.cancelAtPeriodEnd, true);
  assert.equal(cancelled.scheduledPlanCode, null);
  const now = new Date(end.getTime() + 72 * 3600000 + 1);
  subscription = cancelled;
  const renewed = await pay({ targetPlanCode: "agency", idempotencyKey: "agency-after-cancel-001", now });
  assert.equal(renewed.payment.amountCents, 2500);
  const current = await AgentSubscription.findById(subscription._id);
  const credits = await getCredits(account._id, resolveEffectivePlan(current, now));
  assert.equal(credits.granted, 5);
  assert.equal(credits.balance, 5);
  assert.equal(await FeaturedCreditLedger.countDocuments({ accountId: account._id, periodStartAt: renewed.payment.periodStartAt }), 1);
});

test("replacing a paid downgrade with Free does not leave spendable future credits", async () => {
  const start = new Date("2026-01-01T00:00:00Z");
  const end = new Date("2026-02-01T00:00:00Z");
  subscription = await AgentSubscription.findByIdAndUpdate(subscription._id, { planCode: "agency", status: "active", periodStartAt: start, periodEndAt: end, graceEndsAt: new Date(end.getTime() + 72 * 3600000), billingAnchorDay: 1, version: 2 }, { returnDocument: "after" });
  const scheduled = await pay({ targetPlanCode: "pro", idempotencyKey: "paid-schedule-to-pro-001", now: new Date("2026-01-15T00:00:00Z") });
  subscription = await AgentSubscription.findById(subscription._id);
  assert.equal(await FeaturedCreditLedger.countDocuments({ accountId: account._id, periodStartAt: end }), 0);
  await FeaturedCreditLedger.create({ accountId: account._id, periodStartAt: end, periodEndAt: new Date("2026-03-01T00:00:00Z"), eventType: "grant", delta: 2, paymentId: scheduled.payment._id, grantKey: `legacy-scheduled:${account._id}:${end.getTime()}`, actorUserId: actor._id, idempotencyKey: "legacy-scheduled-grant-001", reason: "legacy scheduled grant fixture" });
  const staleCredits = await getCredits(account._id, { planCode: "agency", periodStartAt: end, periodEndAt: new Date("2026-03-01T00:00:00Z") });
  assert.equal(staleCredits.balance, 0);
  const replaced = await scheduleFreeDowngrade(context(), new Date("2026-01-16T00:00:00Z"));
  assert.equal(replaced.scheduledPlanCode, "free");
  assert.equal(replaced.scheduledPaymentId, null);
  assert.equal(await FeaturedCreditLedger.countDocuments({ accountId: account._id, periodStartAt: end }), 1);
});

test("duplicate period grant attempts are idempotent and append one immutable row", async () => {
  const paid = await pay({ idempotencyKey: "grant-idempotent-payment-1" });
  const payment = paid.payment;
  const periodStartAt = new Date("2026-03-01T00:00:00Z");
  const periodEndAt = new Date("2026-04-01T00:00:00Z");
  await Promise.all(Array.from({ length: 5 }, () => grantPeriodCredits({ accountId: account._id, payment, planCode: "pro", periodStartAt, periodEndAt })));
  assert.equal(await FeaturedCreditLedger.countDocuments({ accountId: account._id, periodStartAt, grantKey: /^credit:allowance:/ }), 1);
  assert.equal((await getCredits(account._id, resolveEffectivePlan(await AgentSubscription.findById(subscription._id), new Date("2026-01-16T00:00:00Z")))).balance, 2);
});

test("cancellation takes precedence over successful paid downgrade; failed/cancelled attempts preserve it", async () => {
  const start = new Date("2026-01-01T00:00:00Z");
  const end = new Date("2026-02-01T00:00:00Z");
  subscription = await AgentSubscription.findByIdAndUpdate(subscription._id, { planCode: "agency", status: "active", periodStartAt: start, periodEndAt: end, graceEndsAt: new Date(end.getTime() + 72 * 3600000), billingAnchorDay: 1, version: 3 }, { returnDocument: "after" });
  const cancelled = await cancelRenewal(context(), new Date("2026-01-15T00:00:00Z"));
  subscription = cancelled;
  await assert.rejects(pay({ targetPlanCode: "pro", idempotencyKey: "blocked-downgrade-success", now: new Date("2026-01-16T00:00:00Z") }), (error) => error.code === "CANCELLATION_SCHEDULED");
  for (const outcome of ["failed", "cancelled"]) {
    const before = await AgentSubscription.findById(subscription._id).lean();
    await pay({ targetPlanCode: "pro", outcome, idempotencyKey: `cancel-attempt-${outcome}`, now: new Date("2026-01-16T00:00:00Z") });
    const after = await AgentSubscription.findById(subscription._id).lean();
    assert.equal(after.cancelAtPeriodEnd, true);
    assert.equal(after.scheduledPlanCode, before.scheduledPlanCode);
    assert.equal(after.periodEndAt.getTime(), before.periodEndAt.getTime());
  }
});

test("explicit same-tier renewal after cancellation preserves paid time and resumes renewal", async () => {
  const start = new Date("2026-01-01T00:00:00Z");
  const end = new Date("2026-02-01T00:00:00Z");
  subscription = await AgentSubscription.findByIdAndUpdate(subscription._id, { planCode: "pro", status: "active", periodStartAt: start, periodEndAt: end, graceEndsAt: new Date(end.getTime() + 72 * 3600000), billingAnchorDay: 1, version: 2 }, { returnDocument: "after" });
  subscription = await cancelRenewal(context(), new Date("2026-01-15T00:00:00Z"));
  const renewed = await pay({ targetPlanCode: "pro", idempotencyKey: "explicit-resubscribe-001", now: new Date("2026-01-16T00:00:00Z") });
  assert.equal(renewed.payment.action, "renewal");
  assert.equal(renewed.payment.periodStartAt.getTime(), end.getTime());
  const current = await AgentSubscription.findById(subscription._id);
  assert.equal(current.cancelAtPeriodEnd, false);
  assert.equal(current.periodEndAt.getTime(), new Date("2026-03-01T00:00:00Z").getTime());
});
