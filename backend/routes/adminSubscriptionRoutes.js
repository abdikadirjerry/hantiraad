const express = require("express");
const mongoose = require("mongoose");
const { protect, authorize } = require("../middleware/authMiddleware");
const AgentSubscription = require("../models/AgentSubscription");
const SubscriptionPayment = require("../models/SubscriptionPayment");
const AgentAccount = require("../models/AgentAccount");
const { getPlan } = require("../config/subscriptionPlans");
const { resolveEffectivePlan } = require("../utils/subscriptionBilling");
const { parseStrictIsoDate } = require("../utils/validators");

const router = express.Router();
router.use(protect, authorize("admin"));

router.get("/subscriptions", async (req, res, next) => {
  try {
    const page = Number(req.query.page || 1);
    const limit = Number(req.query.limit || 20);
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) return res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid pagination values." });
    const [subscriptions, total] = await Promise.all([
      AgentSubscription.find({}).sort({ updatedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      AgentSubscription.countDocuments({}),
    ]);
    const accounts = await AgentAccount.find({ _id: mongoose.trusted({ $in: subscriptions.map((item) => item.accountId) }) }).select("type ownerUserId name status").lean();
    const accountById = new Map(accounts.map((account) => [String(account._id), account]));
    const now = new Date();
    const rows = subscriptions.map((subscription) => {
      const effective = resolveEffectivePlan(subscription, now);
      return { ...subscription, account: accountById.get(String(subscription.accountId)) || null, effectivePlan: getPlan(effective.planCode), effectiveReason: effective.reason };
    });
    return res.json({ subscriptions: rows, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) { return next(error); }
});

router.get("/subscription-payments", async (req, res, next) => {
  try {
    const page = Number(req.query.page || 1);
    const limit = Number(req.query.limit || 20);
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) return res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid pagination values." });
    const [payments, total] = await Promise.all([
      SubscriptionPayment.find({}).select("-requestHash").sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      SubscriptionPayment.countDocuments({}),
    ]);
    return res.json({ payments, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) { return next(error); }
});

const MAX_PAYMENT_EXPORT = 10000;
const escapeCsv = (value) => {
  let safe = String(value ?? "");
  if (/^(?:[\u0000-\u001f]|[\s\u0000-\u001f]*[=+\-@])/.test(safe)) safe = `'${safe}`;
  return `"${safe.replace(/"/g, '""')}"`;
};

router.get("/subscription-payments/export", async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.provider !== undefined) {
      if (!["zaad", "edahab"].includes(req.query.provider)) return res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid payment provider filter." });
      filter.provider = req.query.provider;
    }
    if (req.query.outcome !== undefined) {
      if (!["success", "failed", "cancelled"].includes(req.query.outcome)) return res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid payment outcome filter." });
      filter.outcome = req.query.outcome;
    }
    if (req.query.accountId !== undefined) {
      if (!/^[a-f\d]{24}$/i.test(req.query.accountId)) return res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid account ID filter." });
      filter.accountId = req.query.accountId;
    }
    const from = req.query.from === undefined ? null : parseStrictIsoDate(req.query.from);
    const to = req.query.to === undefined ? null : parseStrictIsoDate(req.query.to, true);
    if ((req.query.from !== undefined && !from) || (req.query.to !== undefined && !to) || (from && to && from > to)) {
      return res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid payment date range." });
    }
    if (from || to) filter.createdAt = mongoose.trusted({ ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) });
    const payments = await SubscriptionPayment.find(filter)
      .select("accountId provider outcome mode action amountCents currency sourcePlanCode sourcePlanVersion sourceMonthlyPriceCents targetPlanCode targetPlanVersion targetMonthlyPriceCents periodStartAt periodEndAt mockReference createdAt")
      .sort({ createdAt: -1, _id: -1 }).limit(MAX_PAYMENT_EXPORT + 1).lean();
    if (payments.length > MAX_PAYMENT_EXPORT) return res.status(413).json({ code: "EXPORT_LIMIT_EXCEEDED", message: "This export matches more than 10,000 payments. Narrow the filters or date range." });
    const headers = ["Created At", "Account ID", "Provider", "Mode", "Outcome", "Action", "Amount Cents", "Currency", "Source Plan", "Source Plan Version", "Source Monthly Price Cents", "Target Plan", "Target Plan Version", "Target Monthly Price Cents", "Period Start", "Period End", "Mock Reference"];
    const rows = payments.map((payment) => [payment.createdAt?.toISOString(), payment.accountId, payment.provider, payment.mode, payment.outcome, payment.action, payment.amountCents, payment.currency, payment.sourcePlanCode, payment.sourcePlanVersion, payment.sourceMonthlyPriceCents, payment.targetPlanCode, payment.targetPlanVersion, payment.targetMonthlyPriceCents, payment.periodStartAt?.toISOString(), payment.periodEndAt?.toISOString(), payment.mockReference]);
    const csv = [headers, ...rows].map((row) => row.map(escapeCsv).join(",")).join("\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="hantiraad-subscription-payments.csv"');
    return res.send(`\uFEFF${csv}`);
  } catch (error) { return next(error); }
});

module.exports = router;
