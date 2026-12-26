const crypto = require("node:crypto");
const mongoose = require("mongoose");
const AgentAccount = require("../models/AgentAccount");
const AgentSubscription = require("../models/AgentSubscription");
const SubscriptionPayment = require("../models/SubscriptionPayment");
const FeaturedCreditLedger = require("../models/FeaturedCreditLedger");
const Property = require("../models/Property");
const { getPlan } = require("../config/subscriptionPlans");
const {
  addAnchoredBillingMonths,
  getGraceEnd,
  proratedUpgradeCentsFromMilliseconds,
  resolveEffectivePlan,
} = require("../utils/subscriptionBilling");
const { reconcileAccountVisibility } = require("./entitlementService");

class SubscriptionError extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; }
}

const paymentHash = (payload) => crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
const validIdempotencyKey = (value) => typeof value === "string" && /^[A-Za-z0-9._:-]{8,128}$/.test(value);
const getActiveCreditPeriod = (effective) => ({ start: effective.periodStartAt, end: effective.periodEndAt });
const periodCreditKey = (accountId, periodStartAt, periodEndAt, kind = "allowance") =>
  `credit:${kind}:${String(accountId)}:${new Date(periodStartAt).getTime()}:${new Date(periodEndAt).getTime()}`;

async function getCredits(accountId, effective, options = {}) {
  const period = getActiveCreditPeriod(effective);
  if (!period.start || !period.end || effective.planCode === "free") return { balance: 0, granted: 0, consumed: 0, periodStartAt: period.start, periodEndAt: period.end };
  const rows = await FeaturedCreditLedger.find({ accountId: new mongoose.Types.ObjectId(accountId), periodStartAt: period.start, periodEndAt: period.end })
    .select("eventType delta paymentId idempotencyKey grantKey").session(options.session || null).lean();
  const paymentIds = [...new Set(rows.filter((row) => row.eventType === "grant" && row.paymentId).map((row) => String(row.paymentId)))];
  const scheduledPayments = paymentIds.length
    ? await SubscriptionPayment.find({ _id: mongoose.trusted({ $in: paymentIds }), action: "scheduled_downgrade" }).select("_id targetPlanCode").session(options.session || null).lean()
    : [];
  const scheduledPaymentById = new Map(scheduledPayments.map((payment) => [String(payment._id), payment]));
  const applicableRows = rows.filter((row) => {
    const scheduledPayment = row.eventType === "grant" ? scheduledPaymentById.get(String(row.paymentId)) : null;
    if (!scheduledPayment) return true;
    // Scheduled payment grants are never part of a period until that paid tier is effective.
    return scheduledPayment.targetPlanCode === effective.planCode;
  });
  const totals = {};
  for (const row of applicableRows) totals[row.eventType] = (totals[row.eventType] || 0) + row.delta;
  const granted = (totals.grant || 0) + (totals.upgrade_grant || 0) + Math.max(0, totals.adjustment || 0);
  const consumed = Math.abs(Math.min(0, totals.consume || 0)) + Math.abs(Math.min(0, totals.adjustment || 0));
  const allowance = getPlan(effective.planCode)?.featuredCredits || 0;
  const appliedGrant = Math.min(allowance, granted);
  const balance = Math.min(Math.max(0, granted - consumed), Math.max(0, allowance - consumed));
  return { balance, granted: appliedGrant, consumed, periodStartAt: period.start, periodEndAt: period.end };
}

async function addCreditGrant({ accountId, payment, plan, periodStartAt, periodEndAt, delta, eventType, grantKey, session }) {
  if (delta <= 0) return null;
  const existing = await FeaturedCreditLedger.findOne({ grantKey }).session(session || null);
  if (existing) return existing;
  const ledger = new FeaturedCreditLedger({
    accountId,
    periodStartAt,
    periodEndAt,
    eventType,
    delta,
    paymentId: payment._id,
    grantKey,
    actorUserId: payment.initiatedByUserId,
    idempotencyKey: grantKey,
    reason: `${plan.code} plan period credit grant`,
  });
  try {
    await ledger.save({ session });
    return ledger;
  } catch (error) {
    if (error.code !== 11000 || session) throw error;
    const concurrentGrant = await FeaturedCreditLedger.findOne({ grantKey });
    if (concurrentGrant) return concurrentGrant;
    throw error;
  }
}

async function grantPeriodCredits({ accountId, payment, planCode, periodStartAt, periodEndAt, session }) {
  const plan = getPlan(planCode);
  if (!plan || plan.featuredCredits <= 0) return null;
  const grantKey = periodCreditKey(accountId, periodStartAt, periodEndAt);
  return addCreditGrant({ accountId, payment, plan, periodStartAt, periodEndAt, delta: plan.featuredCredits, eventType: "grant", grantKey, session });
}

async function processMockPayment({ accountContext, provider, targetPlanCode, outcome, idempotencyKey, userId, now = new Date() }) {
  if (!["zaad", "edahab"].includes(provider)) throw new SubscriptionError("INVALID_PROVIDER", "Provider must be ZAAD or eDahab.");
  if (!["success", "failed", "cancelled"].includes(outcome)) throw new SubscriptionError("INVALID_OUTCOME", "Outcome must be success, failed, or cancelled.");
  if (!["pro", "agency"].includes(targetPlanCode)) throw new SubscriptionError("INVALID_PLAN", "Choose a paid plan.");
  if (!validIdempotencyKey(idempotencyKey)) throw new SubscriptionError("IDEMPOTENCY_KEY_REQUIRED", "A valid idempotency key is required.");
  const targetPlan = getPlan(targetPlanCode);
  if (!targetPlan) throw new SubscriptionError("INVALID_PLAN", "Unknown target plan.");
  const request = { accountId: String(accountContext.account._id), provider, targetPlanCode, outcome };
  const requestHash = paymentHash(request);
  const paymentSession = await mongoose.startSession();
  let result;
  try {
    await paymentSession.withTransaction(async () => {
      const existing = await SubscriptionPayment.findOne({ idempotencyKey }).session(paymentSession);
      if (existing) {
        if (existing.requestHash !== requestHash) throw new SubscriptionError("IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different request.", 409);
        result = { payment: existing, replayed: true };
        return;
      }
      const account = await AgentAccount.findOne({ _id: accountContext.account._id, status: "active" }).session(paymentSession);
      if (!account) throw new SubscriptionError("ACCOUNT_INACTIVE", "Billing account is not active.", 403);
      const subscription = await AgentSubscription.findOne({ accountId: account._id }).session(paymentSession);
      if (!subscription) throw new SubscriptionError("SUBSCRIPTION_NOT_FOUND", "Account subscription is not initialized.", 409);
      if (!accountContext.subscription || subscription.version !== accountContext.subscription.version) {
        throw new SubscriptionError("SUBSCRIPTION_CONFLICT", "Subscription changed while this request was being prepared. Retry with a new idempotency key.", 409);
      }
      const current = resolveEffectivePlan(subscription, now);
      const currentPlan = getPlan(current.planCode);
      let action;
      let amountCents = targetPlan.monthlyPriceCents;
      let paymentPeriodStart = null;
      let paymentPeriodEnd = null;
      let remainingPeriodSeconds = null;
      let totalPeriodSeconds = null;
      let remainingPeriodMilliseconds = null;
      let totalPeriodMilliseconds = null;
      let calculatedFraction = "";

      if (current.reason === "grace") {
        action = "renewal";
        paymentPeriodStart = now;
        const anchor = now.getUTCDate();
        paymentPeriodEnd = addAnchoredBillingMonths(now, anchor);
      } else if (current.planCode === "free") {
        action = "purchase";
        paymentPeriodStart = now;
        paymentPeriodEnd = addAnchoredBillingMonths(now, now.getUTCDate());
      } else if (targetPlan.monthlyPriceCents > currentPlan.monthlyPriceCents) {
        action = "upgrade";
        const currentStart = current.periodStartAt || subscription.periodStartAt;
        const currentEnd = current.periodEndAt || subscription.periodEndAt;
        paymentPeriodStart = currentStart;
        paymentPeriodEnd = currentEnd;
        totalPeriodMilliseconds = currentEnd.getTime() - currentStart.getTime();
        remainingPeriodMilliseconds = Math.max(0, Math.min(currentEnd.getTime() - now.getTime(), totalPeriodMilliseconds));
        totalPeriodSeconds = totalPeriodMilliseconds / 1000;
        remainingPeriodSeconds = remainingPeriodMilliseconds / 1000;
        amountCents = proratedUpgradeCentsFromMilliseconds(targetPlan.monthlyPriceCents, currentPlan.monthlyPriceCents, remainingPeriodMilliseconds, totalPeriodMilliseconds);
        calculatedFraction = `${remainingPeriodMilliseconds}/${totalPeriodMilliseconds}`;
      } else if (targetPlanCode === current.planCode) {
        action = "renewal";
        const anchor = subscription.billingAnchorDay || subscription.periodStartAt?.getUTCDate() || now.getUTCDate();
        paymentPeriodStart = current.periodEndAt || subscription.periodEndAt;
        paymentPeriodEnd = addAnchoredBillingMonths(paymentPeriodStart, anchor);
      } else {
        action = "scheduled_downgrade";
        paymentPeriodStart = subscription.periodEndAt;
        const anchor = subscription.billingAnchorDay || subscription.periodStartAt?.getUTCDate() || now.getUTCDate();
        paymentPeriodEnd = addAnchoredBillingMonths(paymentPeriodStart, anchor);
      }

      if (subscription.cancelAtPeriodEnd && action === "scheduled_downgrade" && outcome === "success") {
        throw new SubscriptionError("CANCELLATION_SCHEDULED", "Cancellation takes precedence over paid-tier downgrades. Resubscribe with the current tier or wait until Free access begins.", 409);
      }

      const payment = new SubscriptionPayment({
        accountId: account._id,
        subscriptionId: subscription._id,
        initiatedByUserId: userId,
        provider,
        outcome,
        mode: "MOCK/DEMO",
        action,
        amountCents,
        currency: "USD",
        sourcePlanCode: current.planCode,
        sourcePlanVersion: subscription.planVersion,
        sourceMonthlyPriceCents: currentPlan.monthlyPriceCents,
        targetPlanCode,
        targetPlanVersion: targetPlan.version,
        targetMonthlyPriceCents: targetPlan.monthlyPriceCents,
        idempotencyKey,
        requestHash,
        remainingPeriodSeconds,
        totalPeriodSeconds,
        remainingPeriodMilliseconds,
        totalPeriodMilliseconds,
        calculatedFraction,
        periodStartAt: paymentPeriodStart,
        periodEndAt: paymentPeriodEnd,
        mockReference: `MOCK-${crypto.randomUUID()}`,
      });
      await payment.save({ session: paymentSession });

      if (outcome === "success") {
        if (action === "purchase" || (action === "renewal" && current.reason === "grace")) {
          subscription.planCode = targetPlanCode;
          subscription.planVersion = targetPlan.version;
          subscription.status = "active";
          subscription.periodStartAt = paymentPeriodStart;
          subscription.periodEndAt = paymentPeriodEnd;
          subscription.graceEndsAt = getGraceEnd(paymentPeriodEnd);
          subscription.billingAnchorDay = paymentPeriodStart.getUTCDate();
          subscription.cancelAtPeriodEnd = false;
          subscription.scheduledPlanCode = null;
          subscription.scheduledPeriodStartAt = null;
          subscription.scheduledPeriodEndAt = null;
          subscription.scheduledPaymentId = null;
          subscription.version += 1;
          await subscription.save({ session: paymentSession });
          await grantPeriodCredits({ accountId: account._id, payment, planCode: targetPlanCode, periodStartAt: paymentPeriodStart, periodEndAt: paymentPeriodEnd, session: paymentSession });
          await reconcileAccountVisibility(account._id, { session: paymentSession, now });
        } else if (action === "upgrade") {
          subscription.planCode = targetPlanCode;
          subscription.planVersion = targetPlan.version;
          subscription.status = "active";
          subscription.cancelAtPeriodEnd = false;
          subscription.scheduledPlanCode = null;
          subscription.scheduledPeriodStartAt = null;
          subscription.scheduledPeriodEndAt = null;
          subscription.scheduledPaymentId = null;
          subscription.version += 1;
          await subscription.save({ session: paymentSession });
          const periodStartAt = current.periodStartAt || subscription.periodStartAt;
          const periodEndAt = current.periodEndAt || subscription.periodEndAt;
          const existingCredits = await getCredits(account._id, { ...current, planCode: current.planCode }, { session: paymentSession });
          const allowanceDelta = Math.max(0, targetPlan.featuredCredits - existingCredits.granted);
          await addCreditGrant({ accountId: account._id, payment, plan: targetPlan, periodStartAt, periodEndAt, delta: allowanceDelta, eventType: "upgrade_grant", grantKey: periodCreditKey(account._id, periodStartAt, periodEndAt, "upgrade"), session: paymentSession });
          await reconcileAccountVisibility(account._id, { session: paymentSession, now });
        } else if (action === "renewal") {
          const nextStart = paymentPeriodStart;
          const nextEnd = paymentPeriodEnd;
          subscription.periodStartAt = nextStart;
          subscription.periodEndAt = nextEnd;
          subscription.graceEndsAt = getGraceEnd(nextEnd);
          subscription.status = "active";
          subscription.cancelAtPeriodEnd = false;
          subscription.scheduledPlanCode = null;
          subscription.scheduledPeriodStartAt = null;
          subscription.scheduledPeriodEndAt = null;
          subscription.scheduledPaymentId = null;
          subscription.version += 1;
          await subscription.save({ session: paymentSession });
          await grantPeriodCredits({ accountId: account._id, payment, planCode: targetPlanCode, periodStartAt: nextStart, periodEndAt: nextEnd, session: paymentSession });
          await reconcileAccountVisibility(account._id, { session: paymentSession, now });
        } else if (action === "scheduled_downgrade") {
          subscription.scheduledPlanCode = targetPlanCode;
          subscription.scheduledPeriodStartAt = paymentPeriodStart;
          subscription.scheduledPeriodEndAt = paymentPeriodEnd;
          subscription.scheduledPaymentId = payment._id;
          subscription.version += 1;
          await subscription.save({ session: paymentSession });
        }
      }
      result = { payment, replayed: false };
    });
    return result;
  } catch (error) {
    if (error.code === 11000) {
      const existing = await SubscriptionPayment.findOne({ idempotencyKey });
      if (existing?.requestHash === requestHash) return { payment: existing, replayed: true };
      if (existing) throw new SubscriptionError("IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different request.", 409);
    }
    throw error;
  } finally { await paymentSession.endSession(); }
}

async function cancelRenewal(context, now = new Date()) {
  return AgentSubscription.findOneAndUpdate(
    { _id: context.subscription._id, version: context.subscription.version, planCode: mongoose.trusted({ $in: ["pro", "agency"] }), periodEndAt: mongoose.trusted({ $gt: now }) },
    { $set: { cancelAtPeriodEnd: true, scheduledPlanCode: context.subscription.scheduledPlanCode === "free" ? "free" : null, scheduledPeriodStartAt: null, scheduledPeriodEndAt: null, scheduledPaymentId: null }, $inc: { version: 1 } },
    { returnDocument: "after" },
  );
}

async function scheduleFreeDowngrade(context, now = new Date()) {
  if (!context.subscription || !["pro", "agency"].includes(context.subscription.planCode) || !context.subscription.periodEndAt || context.subscription.periodEndAt <= now) {
    throw new SubscriptionError("NO_ACTIVE_PAID_PERIOD", "A Free downgrade requires an active paid period.", 409);
  }
  if (context.subscription.cancelAtPeriodEnd) throw new SubscriptionError("CANCELLATION_SCHEDULED", "Cancellation already stops renewal.", 409);
  return AgentSubscription.findOneAndUpdate(
    { _id: context.subscription._id, version: context.subscription.version },
    { $set: { scheduledPlanCode: "free", scheduledPeriodStartAt: null, scheduledPeriodEndAt: null, scheduledPaymentId: null }, $inc: { version: 1 } },
    { returnDocument: "after" },
  );
}

async function consumeFeaturedCredit({ context, propertyId, idempotencyKey, actorUserId }) {
  if (!validIdempotencyKey(idempotencyKey)) throw new SubscriptionError("IDEMPOTENCY_KEY_REQUIRED", "A valid idempotency key is required.");
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const prior = await FeaturedCreditLedger.findOne({ idempotencyKey }).session(session);
      if (prior) {
        if (String(prior.accountId) !== String(context.account._id) || String(prior.propertyId) !== String(propertyId)) throw new SubscriptionError("IDEMPOTENCY_CONFLICT", "This credit key belongs to another request.", 409);
        result = prior;
        return;
      }
      const subscription = await AgentSubscription.findOneAndUpdate({ _id: context.subscription._id, version: context.subscription.version }, { $inc: { version: 1 } }, { returnDocument: "after", session });
      if (!subscription) throw new SubscriptionError("SUBSCRIPTION_CONFLICT", "Subscription changed. Retry the request.", 409);
      const effective = resolveEffectivePlan(subscription, new Date());
      if (!getPlan(effective.planCode)?.featuredCredits) throw new SubscriptionError("FEATURED_CREDITS_UNAVAILABLE", "This plan has no featured credits.", 403);
      const property = await Property.findOne({ _id: propertyId, accountId: context.account._id, status: "approved", availability: "available", entitlementVisibility: mongoose.trusted({ $ne: "hidden" }), isFeatured: mongoose.trusted({ $ne: true }) }).session(session);
      if (!property) throw new SubscriptionError("PROPERTY_NOT_FEATUREABLE", "An owned approved available property is required.", 404);
      const credits = await getCredits(context.account._id, effective, { session });
      if (credits.balance <= 0) throw new SubscriptionError("NO_FEATURED_CREDITS", "No featured credits remain for this billing period.", 409);
      const [ledger] = await FeaturedCreditLedger.create([{
        accountId: context.account._id,
        periodStartAt: effective.periodStartAt,
        periodEndAt: effective.periodEndAt,
        eventType: "consume",
        delta: -1,
        propertyId: property._id,
        actorUserId,
        idempotencyKey,
        reason: "Featured listing credit consumed",
      }], { session });
      property.isFeatured = true;
      property.featuredAt = new Date();
      await property.save({ session });
      result = ledger;
    });
    return result;
  } finally { await session.endSession(); }
}

async function unfeatureProperty({ context, propertyId }) {
  const property = await Property.findOne({ _id: propertyId, accountId: context.account._id });
  if (!property) throw new SubscriptionError("PROPERTY_NOT_FOUND", "Property not found.", 404);
  if (!property.isFeatured) return property;
  property.isFeatured = false;
  property.featuredAt = null;
  await property.save();
  return property;
}

module.exports = {
  SubscriptionError,
  paymentHash,
  validIdempotencyKey,
  processMockPayment,
  getCredits,
  grantPeriodCredits,
  cancelRenewal,
  scheduleFreeDowngrade,
  consumeFeaturedCredit,
  unfeatureProperty,
};
