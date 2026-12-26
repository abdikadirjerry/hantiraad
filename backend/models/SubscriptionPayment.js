const mongoose = require("mongoose");

const subscriptionPaymentSchema = new mongoose.Schema({
  accountId: { type: mongoose.Schema.Types.ObjectId, ref: "AgentAccount", required: true, immutable: true },
  subscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: "AgentSubscription", required: true, immutable: true },
  initiatedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  provider: { type: String, enum: ["zaad", "edahab"], required: true, immutable: true },
  outcome: { type: String, enum: ["success", "failed", "cancelled"], required: true, immutable: true },
  mode: { type: String, enum: ["MOCK/DEMO"], required: true, default: "MOCK/DEMO", immutable: true },
  action: { type: String, enum: ["purchase", "upgrade", "renewal", "scheduled_downgrade"], required: true, immutable: true },
  amountCents: { type: Number, min: 0, max: 10000000000000, required: true, immutable: true },
  currency: { type: String, enum: ["USD"], required: true, default: "USD", immutable: true },
  sourcePlanCode: { type: String, enum: ["free", "pro", "agency"], required: true, immutable: true },
  sourcePlanVersion: { type: Number, min: 1, required: true, immutable: true },
  sourceMonthlyPriceCents: { type: Number, min: 0, required: true, immutable: true },
  targetPlanCode: { type: String, enum: ["pro", "agency"], required: true, immutable: true },
  targetPlanVersion: { type: Number, min: 1, required: true, immutable: true },
  targetMonthlyPriceCents: { type: Number, min: 1, required: true, immutable: true },
  idempotencyKey: { type: String, required: true, trim: true, minlength: 8, maxlength: 128, immutable: true },
  requestHash: { type: String, required: true, minlength: 64, maxlength: 64, immutable: true },
  remainingPeriodSeconds: { type: Number, min: 0, default: null, immutable: true },
  totalPeriodSeconds: { type: Number, min: 1, default: null, immutable: true },
  remainingPeriodMilliseconds: { type: Number, min: 0, default: null, immutable: true },
  totalPeriodMilliseconds: { type: Number, min: 1, default: null, immutable: true },
  calculatedFraction: { type: String, default: "", maxlength: 80, immutable: true },
  periodStartAt: { type: Date, default: null, immutable: true },
  periodEndAt: { type: Date, default: null, immutable: true },
  mockReference: { type: String, required: true, immutable: true },
}, { timestamps: true });

subscriptionPaymentSchema.index({ idempotencyKey: 1 }, { unique: true });
subscriptionPaymentSchema.index({ accountId: 1, createdAt: -1 });
subscriptionPaymentSchema.index({ outcome: 1, createdAt: -1 });

for (const op of ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "deleteOne", "deleteMany", "findOneAndDelete"]) {
  subscriptionPaymentSchema.pre(op, function rejectPaymentMutation() {
    throw new Error("Subscription payment history is immutable.");
  });
}

module.exports = mongoose.model("SubscriptionPayment", subscriptionPaymentSchema);
