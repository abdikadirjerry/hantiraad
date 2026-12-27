const express = require("express");
const { protect, authorize } = require("../middleware/authMiddleware");
const { AccountAccessError, resolveAccountContext } = require("../services/agentAccountService");
const PropertyTransfer = require("../models/PropertyTransfer");
const { TransferError, acceptTransfer, getTransfer, initiateTransfer, rejectTransfer, serialize } = require("../services/propertyTransferService");

const router = express.Router();
router.use(protect, authorize("agent"));

function sendError(res, error) {
  if (error instanceof AccountAccessError || error instanceof TransferError) return res.status(error.status).json({ code: error.code, message: error.message });
  if (error?.name === "MongoServerError" || error?.name === "MongoNetworkError" || error?.code === 20) return res.status(503).json({ code: "TRANSFER_STORAGE_UNAVAILABLE", message: "Transfer storage safeguards are unavailable." });
  return res.status(500).json({ code: "TRANSFER_SERVICE_ERROR", message: "Property transfer could not be completed." });
}
async function context(req, permission = "membership") {
  return resolveAccountContext(req.user, req.get("x-agent-account-id") || req.query.accountId || req.body?.accountId, permission);
}

router.get("/", async (req, res) => {
  try {
    const selected = await context(req);
    if (selected.role !== "owner" || String(selected.account.ownerUserId) !== String(req.user._id)) return res.status(403).json({ code: "TRANSFER_FORBIDDEN", message: "Only an account Owner can view transfer requests." });
    const page = req.query.page === undefined ? 1 : Number(req.query.page);
    const limit = req.query.limit === undefined ? 25 : Number(req.query.limit);
    if (!Number.isSafeInteger(page) || page < 1 || page > 10000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) return res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid transfer pagination." });
    const filter = { $or: [{ sourceAccountId: selected.account._id }, { targetAccountId: selected.account._id }] };
    if (req.query.state) {
      if (!["awaiting_target_acceptance", "completed", "rejected"].includes(req.query.state)) return res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid transfer state." });
      filter.state = req.query.state;
    }
    const [items, total] = await Promise.all([PropertyTransfer.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit), PropertyTransfer.countDocuments(filter)]);
    return res.json({ transfers: items.map(serialize), pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) { return sendError(res, error); }
});

router.post("/", async (req, res) => {
  try {
    if (!req.body || Object.keys(req.body).some((key) => !["propertyId", "targetAccountId"].includes(key))) return res.status(400).json({ code: "VALIDATION_ERROR", message: "Only propertyId and targetAccountId are accepted." });
    const sourceContext = await context(req);
    const result = await initiateTransfer({ sourceContext, user: req.user, targetAccountId: req.body.targetAccountId, propertyId: req.body.propertyId, key: req.get("Idempotency-Key") });
    return res.status(result.replayed ? 200 : 201).json({ transfer: serialize(result.transfer), replayed: result.replayed });
  } catch (error) { return sendError(res, error); }
});

router.post("/:id/accept", async (req, res) => {
  try {
    if (req.body && Object.keys(req.body).length) return res.status(400).json({ code: "VALIDATION_ERROR", message: "Transfer acceptance does not accept actor or account fields." });
    const targetContext = await context(req);
    const transfer = await acceptTransfer({ transferId: req.params.id, targetContext, user: req.user });
    return res.json({ transfer: serialize(transfer), propertyAccountId: String(transfer.targetAccountId) });
  } catch (error) { return sendError(res, error); }
});

router.post("/:id/reject", async (req, res) => {
  try {
    if (req.body && Object.keys(req.body).length) return res.status(400).json({ code: "VALIDATION_ERROR", message: "Transfer rejection does not accept actor or account fields." });
    const targetContext = await context(req);
    const transfer = await rejectTransfer({ transferId: req.params.id, targetContext, user: req.user });
    return res.json({ transfer: serialize(transfer) });
  } catch (error) { return sendError(res, error); }
});

router.get("/:id", async (req, res) => {
  try {
    const selected = await context(req);
    const transfer = await getTransfer({ transferId: req.params.id, context: selected, user: req.user });
    return res.json({ transfer: serialize(transfer) });
  } catch (error) { return sendError(res, error); }
});

module.exports = router;
