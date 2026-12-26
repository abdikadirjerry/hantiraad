const mongoose = require("mongoose");

const agentSubscriptionSchema = new mongoose.Schema({
  accountId: { type: mongoose.Schema.Types.ObjectId, ref: "AgentAccount", required: true, immutable: true },
  planCode: { type: String, enum: ["free", "pro", "agency"], default: "free", required: true },
  planVersion: { type: Number, min: 1, default: 1, required: true },
  status: { type: String, enum: ["free", "active", "cancelled", "expired"], default: "free", required: true },
  periodStartAt: { type: Date, default: null },
  periodEndAt: { type: Date, default: null },
  graceEndsAt: { type: Date, default: null },
  billingAnchorDay: { type: Number, min: 1, max: 31, default: null },
  cancelAtPeriodEnd: { type: Boolean, default: false },
  scheduledPlanCode: { type: String, enum: ["free", "pro", "agency", null], default: null },
  scheduledPeriodStartAt: { type: Date, default: null },
  scheduledPeriodEndAt: { type: Date, default: null },
  scheduledPaymentId: { type: mongoose.Schema.Types.ObjectId, ref: "SubscriptionPayment", default: null },
  version: { type: Number, min: 0, default: 0 },
}, { timestamps: true });

agentSubscriptionSchema.index({ accountId: 1 }, { unique: true });
agentSubscriptionSchema.index({ status: 1, periodEndAt: 1 });

module.exports = mongoose.model("AgentSubscription", agentSubscriptionSchema);
