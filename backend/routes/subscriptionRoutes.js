const express = require("express");
const mongoose = require("mongoose");
const AgentSubscription = require("../models/AgentSubscription");
const SubscriptionPayment = require("../models/SubscriptionPayment");
const FeaturedCreditLedger = require("../models/FeaturedCreditLedger");
const { protect, authorize } = require("../middleware/authMiddleware");
const { listPlans, getPlan } = require("../config/subscriptionPlans");
const { assertMockPaymentEnabled, isMockPaymentEnabled } = require("../config/mockPaymentPolicy");
const { resolveAccountContext, AccountAccessError } = require("../services/agentAccountService");
const { resolveEffectivePlan, getGraceEnd } = require("../utils/subscriptionBilling");
const { SubscriptionError, processMockPayment, getCredits, cancelRenewal, scheduleFreeDowngrade, consumeFeaturedCredit, unfeatureProperty } = require("../services/subscriptionService");
const { countActiveListings } = require("../services/entitlementService");

const router = express.Router();
router.get("/plans", (_req, res) => res.json({
  plans: listPlans(),
  currency: "USD",
  mockPaymentsEnabled: isMockPaymentEnabled(),
}));
router.use(protect, authorize("agent"));

const accountIdFrom = (req) => req.get("x-agent-account-id") || req.query.accountId || req.body?.accountId;
const sendError = (res, error, next) => {
  if (error instanceof AccountAccessError || error instanceof SubscriptionError) return res.status(error.status).json({ code: error.code, message: error.message });
  if (error?.code === 11000) return res.status(409).json({ code: "IDEMPOTENCY_CONFLICT", message: "A payment or ledger request with this key already exists." });
  if (error?.status && error?.code) return res.status(error.status).json({ code: error.code, message: error.message });
  return next(error);
};

router.get("/", async (req, res, next) => {
  try {
    const context = await resolveAccountContext(req.user, accountIdFrom(req), "read");
    const effective = resolveEffectivePlan(context.subscription);
    const plan = getPlan(effective.planCode);
    const activeListings = await countActiveListings(context.account);
    const credits = await getCredits(context.account._id, effective);
    return res.json({
      account: { _id: context.account._id, type: context.account.type, name: context.account.name, role: context.role },
      plan: { ...plan },
      effectiveReason: effective.reason,
      subscription: context.subscription,
      usage: { activeListings, listingLimit: plan.activeListings, featuredCredits: credits.balance },
    });
  } catch (error) { return sendError(res, error, next); }
});

router.get("/payments", async (req, res, next) => {
  try {
    const context = await resolveAccountContext(req.user, accountIdFrom(req), "billing");
    const page = Number(req.query.page || 1);
    const limit = Number(req.query.limit || 20);
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) return res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid pagination values." });
    const [payments, total] = await Promise.all([
      SubscriptionPayment.find({ accountId: context.account._id }).select("-requestHash -mockReference").sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      SubscriptionPayment.countDocuments({ accountId: context.account._id }),
    ]);
    return res.json({ payments, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) { return sendError(res, error, next); }
});

router.post("/payments", async (req, res, next) => {
  try {
    assertMockPaymentEnabled();
    const context = await resolveAccountContext(req.user, accountIdFrom(req), "billing");
    const idempotencyKey = req.get("idempotency-key") || req.body?.idempotencyKey;
    const result = await processMockPayment({
      accountContext: context,
      provider: req.body?.provider,
      targetPlanCode: req.body?.targetPlanCode,
      outcome: req.body?.outcome,
      idempotencyKey,
      userId: req.user._id,
    });
    const status = result.payment.outcome === "success" ? 200 : 402;
    const payment = result.payment.toObject ? result.payment.toObject() : { ...result.payment };
    delete payment.requestHash;
    return res.status(status).json({ payment, replayed: result.replayed, mode: "MOCK/DEMO" });
  } catch (error) { return sendError(res, error, next); }
});

router.post("/cancel", async (req, res, next) => {
  try {
    const context = await resolveAccountContext(req.user, accountIdFrom(req), "billing");
    const subscription = await cancelRenewal(context);
    if (!subscription) return res.status(409).json({ code: "NO_ACTIVE_PAID_PERIOD", message: "There is no active paid period to cancel." });
    return res.json({ subscription });
  } catch (error) { return sendError(res, error, next); }
});

router.post("/downgrade", async (req, res, next) => {
  try {
    const context = await resolveAccountContext(req.user, accountIdFrom(req), "billing");
    if (req.body?.targetPlanCode !== "free") return res.status(400).json({ code: "PAYMENT_REQUIRED", message: "Paid-tier downgrades require a successful synchronous mock payment for the target tier." });
    const subscription = await scheduleFreeDowngrade(context);
    return res.json({ subscription });
  } catch (error) { return sendError(res, error, next); }
});

router.get("/credits", async (req, res, next) => {
  try {
    const context = await resolveAccountContext(req.user, accountIdFrom(req), "property");
    const effective = resolveEffectivePlan(context.subscription);
    return res.json(await getCredits(context.account._id, effective));
  } catch (error) { return sendError(res, error, next); }
});

router.post("/credits/consume", async (req, res, next) => {
  try {
    const context = await resolveAccountContext(req.user, accountIdFrom(req), "property");
    if (!mongoose.isValidObjectId(req.body?.propertyId)) return res.status(400).json({ code: "INVALID_PROPERTY_ID", message: "Invalid property ID." });
    const ledger = await consumeFeaturedCredit({ context, propertyId: req.body.propertyId, idempotencyKey: req.get("idempotency-key") || req.body?.idempotencyKey, actorUserId: req.user._id });
    return res.status(201).json({ ledger });
  } catch (error) { return sendError(res, error, next); }
});

router.delete("/properties/:propertyId/featured", async (req, res, next) => {
  try {
    const context = await resolveAccountContext(req.user, accountIdFrom(req), "property");
    if (!mongoose.isValidObjectId(req.params.propertyId)) return res.status(400).json({ code: "INVALID_PROPERTY_ID", message: "Invalid property ID." });
    const property = await unfeatureProperty({ context, propertyId: req.params.propertyId });
    return res.json({ property });
  } catch (error) { return sendError(res, error, next); }
});

module.exports = router;
