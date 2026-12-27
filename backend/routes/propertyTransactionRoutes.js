const express = require("express");

const { protect, authorize } = require("../middleware/authMiddleware");
const { AccountAccessError, resolveAccountContext } = require("../services/agentAccountService");
const {
  PropertyTransactionApiError,
  createAdjustment,
  createPayment,
  createRefund,
  getChildRecord,
  getPayment,
  getRevenueSummary,
  getRelatedFinancialRecords,
  isStorageUnavailable,
  listPayments,
  listPropertyPayments,
  serializePayment,
  serializePropertyTransaction,
} = require("../services/propertyTransactionService");

const router = express.Router();

function requestedAccountId(req) {
  return req.get("x-agent-account-id") || req.query.accountId || null;
}

async function resolveFinancialContext(req, res, next) {
  try {
    req.accountContext = await resolveAccountContext(req.user, requestedAccountId(req), "financial");
    return next();
  } catch (error) {
    if (error instanceof AccountAccessError) {
      return res.status(error.status).json({ code: error.code, message: error.message });
    }
    return sendRouteError(res, error);
  }
}

function sendRouteError(res, error) {
  if (error instanceof PropertyTransactionApiError) {
    const payload = { code: error.code, message: error.message };
    if (error.errors !== undefined) payload.errors = error.errors;
    return res.status(error.status).json(payload);
  }
  if (error?.name === "ValidationError") {
    return res.status(400).json({
      code: "VALIDATION_ERROR",
      message: "Payment validation failed.",
      errors: Object.values(error.errors).map((item) => item.message),
    });
  }
  if (error?.name === "CastError") {
    return res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid Payment input." });
  }
  if (error?.code === 11000) {
    return res.status(409).json({
      code: "IDEMPOTENCY_KEY_REUSED",
      message: "This idempotency key was already used with a different request.",
    });
  }
  if (isStorageUnavailable(error) || error?.name === "MongoServerError" || /buffering timed out/i.test(error?.message || "")) {
    return res.status(503).json({
      code: "PAYMENT_STORAGE_UNAVAILABLE",
      message: "Payment service is temporarily unavailable.",
    });
  }
  return res.status(500).json({
    code: "PAYMENT_SERVICE_ERROR",
    message: "Payment request could not be completed.",
  });
}

router.use(protect, authorize("agent"), resolveFinancialContext);

router.post("/:paymentId/adjustments", async (req, res) => {
  try {
    const result = await createAdjustment({
      account: req.accountContext.account,
      user: req.user,
      paymentId: req.params.paymentId,
      body: req.body,
      idempotencyHeader: req.get("Idempotency-Key"),
    });
    return res.status(result.replayed ? 200 : 201).json({ adjustment: serializePropertyTransaction(result.record), replayed: result.replayed });
  } catch (error) {
    return sendRouteError(res, error);
  }
});

router.post("/:paymentId/refunds", async (req, res) => {
  try {
    const result = await createRefund({
      account: req.accountContext.account,
      user: req.user,
      paymentId: req.params.paymentId,
      body: req.body,
      idempotencyHeader: req.get("Idempotency-Key"),
    });
    return res.status(result.replayed ? 200 : 201).json({ refund: serializePropertyTransaction(result.record), replayed: result.replayed });
  } catch (error) {
    return sendRouteError(res, error);
  }
});

router.get("/adjustments/:id", async (req, res) => {
  try {
    const adjustment = await getChildRecord({ account: req.accountContext.account, recordId: req.params.id, recordType: "adjustment" });
    return res.json({ adjustment });
  } catch (error) {
    return sendRouteError(res, error);
  }
});

router.get("/refunds/:id", async (req, res) => {
  try {
    const refund = await getChildRecord({ account: req.accountContext.account, recordId: req.params.id, recordType: "refund" });
    return res.json({ refund });
  } catch (error) {
    return sendRouteError(res, error);
  }
});

router.get("/:paymentId/adjustments-refunds", async (req, res) => {
  try {
    return res.json(await getRelatedFinancialRecords({
      account: req.accountContext.account,
      paymentId: req.params.paymentId,
      query: req.query,
    }));
  } catch (error) {
    return sendRouteError(res, error);
  }
});

router.post("/", async (req, res) => {
  try {
    const result = await createPayment({
      account: req.accountContext.account,
      user: req.user,
      body: req.body,
      idempotencyHeader: req.get("Idempotency-Key"),
    });
    return res.status(201).json({
      payment: serializePayment(result.payment),
      replayed: result.replayed,
      message: "Confirmed means you self-reported that payment was received; it does not mean HantiRaad or a provider verified it.",
    });
  } catch (error) {
    return sendRouteError(res, error);
  }
});

router.get("/", async (req, res) => {
  try {
    const result = await listPayments({ account: req.accountContext.account, query: req.query });
    return res.json(result);
  } catch (error) {
    return sendRouteError(res, error);
  }
});

router.get("/properties/:propertyId/payments", async (req, res) => {
  try {
    const result = await listPropertyPayments({
      account: req.accountContext.account,
      propertyId: req.params.propertyId,
      query: req.query,
    });
    return res.json(result);
  } catch (error) {
    return sendRouteError(res, error);
  }
});

router.get("/revenue", async (req, res) => {
  try {
    if (!["pro", "agency"].includes(req.accountContext.effectivePlanCode)) {
      return res.status(403).json({ code: "FINANCIAL_PLAN_REQUIRED", message: "Revenue summaries are available on Pro and Agency plans." });
    }
    const revenue = await getRevenueSummary(req.accountContext.account);
    const agencyBreakdown = req.accountContext.account.type === "agency" && ["owner", "admin"].includes(req.accountContext.role);
    const result = {
      grossPaymentsCents: revenue.grossPaymentsCents,
      adjustmentsCents: revenue.adjustmentsCents,
      refundsCents: revenue.refundsCents,
      netRevenueCents: revenue.netRevenueCents,
      ...(agencyBreakdown ? { saleRevenue: revenue.saleRevenue, rentRevenue: revenue.rentRevenue } : {}),
    };
    return res.json(result);
  } catch (error) {
    return res.status(503).json({ code: "REVENUE_UNAVAILABLE", message: "Property revenue is temporarily unavailable." });
  }
});

router.get("/:id", async (req, res) => {
  try {
    const payment = await getPayment({ account: req.accountContext.account, paymentId: req.params.id });
    return res.json({ payment });
  } catch (error) {
    return sendRouteError(res, error);
  }
});

module.exports = router;
