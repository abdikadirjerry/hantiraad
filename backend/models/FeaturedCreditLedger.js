const mongoose = require("mongoose");

const featuredCreditLedgerSchema = new mongoose.Schema({
  accountId: { type: mongoose.Schema.Types.ObjectId, ref: "AgentAccount", required: true, immutable: true },
  periodStartAt: { type: Date, required: true, immutable: true },
  periodEndAt: { type: Date, required: true, immutable: true },
  eventType: { type: String, enum: ["grant", "upgrade_grant", "consume", "adjustment"], required: true, immutable: true },
  delta: { type: Number, min: -100, max: 100, required: true, immutable: true },
  propertyId: { type: mongoose.Schema.Types.ObjectId, ref: "Property", default: null, immutable: true },
  paymentId: { type: mongoose.Schema.Types.ObjectId, ref: "SubscriptionPayment", default: null, immutable: true },
  grantKey: { type: String, trim: true, maxlength: 160, immutable: true },
  actorUserId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  idempotencyKey: { type: String, required: true, trim: true, minlength: 8, maxlength: 160, immutable: true },
  reason: { type: String, trim: true, maxlength: 240, default: "", immutable: true },
}, { timestamps: true });

featuredCreditLedgerSchema.index({ idempotencyKey: 1 }, { unique: true });
featuredCreditLedgerSchema.index({ grantKey: 1 }, { unique: true, sparse: true });
featuredCreditLedgerSchema.index({ accountId: 1, periodStartAt: 1, createdAt: 1 });
featuredCreditLedgerSchema.index({ accountId: 1, periodStartAt: 1, eventType: 1 });

for (const op of ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "deleteOne", "deleteMany", "findOneAndDelete"]) {
  featuredCreditLedgerSchema.pre(op, function rejectLedgerMutation() {
    throw new Error("Featured credit ledger is append-only.");
  });
}

module.exports = mongoose.model("FeaturedCreditLedger", featuredCreditLedgerSchema);
