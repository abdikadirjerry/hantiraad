const mongoose = require("mongoose");

const eventSchema = new mongoose.Schema({
  type: { type: String, enum: ["initiated", "accepted", "rejected", "completed"], required: true, immutable: true },
  actorUserId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  accountId: { type: mongoose.Schema.Types.ObjectId, ref: "AgentAccount", required: true, immutable: true },
  at: { type: Date, required: true, immutable: true },
}, { _id: false });

const schema = new mongoose.Schema({
  propertyId: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true, immutable: true, index: true },
  sourceAccountId: { type: mongoose.Schema.Types.ObjectId, ref: "AgentAccount", required: true, immutable: true },
  targetAccountId: { type: mongoose.Schema.Types.ObjectId, ref: "AgentAccount", required: true, immutable: true },
  initiatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  acceptedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  rejectedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  state: { type: String, enum: ["awaiting_target_acceptance", "completed", "rejected"], default: "awaiting_target_acceptance" },
  version: { type: Number, min: 0, default: 0 },
  events: { type: [eventSchema], required: true },
  idempotencyKey: { type: String, required: true, immutable: true, minlength: 8, maxlength: 128 },
}, { timestamps: true, autoIndex: false });

schema.index({ propertyId: 1 }, { unique: true, partialFilterExpression: { state: "awaiting_target_acceptance" }, name: "uniq_pending_property_transfer" });
schema.index({ sourceAccountId: 1, createdAt: -1, _id: -1 });
schema.index({ targetAccountId: 1, state: 1, createdAt: -1, _id: -1 });
schema.index({ sourceAccountId: 1, idempotencyKey: 1 }, { unique: true, name: "uniq_transfer_source_idempotency" });

schema.pre("save", async function preserveTransferAuditHistory() {
  if (this.isNew) return;
  const session = this.$session() || null;
  const previous = await this.constructor.findById(this._id).select("state events").session(session);
  if (!previous || previous.state !== "awaiting_target_acceptance") throw new Error("A completed property transfer is immutable.");
  if (this.events.length < previous.events.length || this.events.length > previous.events.length + 2) throw new Error("Transfer audit history is append-only.");
  for (let index = 0; index < previous.events.length; index += 1) {
    const oldEvent = previous.events[index];
    const currentEvent = this.events[index];
    if (oldEvent.type !== currentEvent.type || String(oldEvent.actorUserId) !== String(currentEvent.actorUserId) || String(oldEvent.accountId) !== String(currentEvent.accountId) || oldEvent.at.getTime() !== currentEvent.at.getTime()) throw new Error("Transfer audit history is append-only.");
  }
  const appended = this.events.slice(previous.events.length);
  if (this.state === "completed" && (appended.length !== 2 || appended[0].type !== "accepted" || appended[1].type !== "completed")) throw new Error("Transfer completion requires both Owner audit events.");
  if (this.state === "rejected" && (appended.length !== 1 || appended[0].type !== "rejected")) throw new Error("Transfer rejection requires a target Owner audit event.");
  if (this.state === "awaiting_target_acceptance") throw new Error("A pending transfer cannot be rewritten.");
});

module.exports = mongoose.model("PropertyTransfer", schema);
