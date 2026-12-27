const mongoose = require("mongoose");
const Property = require("../models/Property");
const PropertyTransfer = require("../models/PropertyTransfer");
const { buildAccountOwnershipFilter } = require("./entitlementService");
const { isValidObjectId } = require("../utils/validators");
const {
  REQUIRED_TRANSFER_IDEMPOTENCY_INDEX,
  REQUIRED_TRANSFER_PENDING_INDEX,
  matchesIndex,
} = require("../utils/indexDefinition");

class TransferError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

function requireOwner(context, user) {
  if (context.role !== "owner" || String(context.account.ownerUserId) !== String(user._id)) {
    throw new TransferError(403, "TRANSFER_FORBIDDEN", "Only the account Owner can perform this transfer action.");
  }
}

function idempotencyKey(value) {
  if (typeof value !== "string" || /[^\x20-\x7e]/.test(value)) {
    throw new TransferError(400, "VALIDATION_ERROR", "Idempotency-Key must contain printable ASCII characters only.");
  }
  const key = value.replace(/^ +| +$/g, "");
  if (key.length < 8 || key.length > 128 || !/^[\x20-\x7e]+$/.test(key)) {
    throw new TransferError(400, "VALIDATION_ERROR", "Idempotency-Key must contain 8 to 128 printable ASCII characters.");
  }
  return key;
}

async function assertTransferIndexesReady() {
  try {
    const indexes = await PropertyTransfer.collection.indexes();
    const uniqueKey = indexes.some((index) =>
      matchesIndex(index, REQUIRED_TRANSFER_IDEMPOTENCY_INDEX)
    );
    const pendingProperty = indexes.some((index) =>
      matchesIndex(index, REQUIRED_TRANSFER_PENDING_INDEX)
    );
    if (uniqueKey && pendingProperty) return;
  } catch { /* fail closed */ }
  throw new TransferError(503, "TRANSFER_STORAGE_UNAVAILABLE", "Transfer safeguards are not ready.");
}

function serialize(transfer) {
  return {
    id: String(transfer._id), propertyId: String(transfer.propertyId),
    sourceAccountId: String(transfer.sourceAccountId), targetAccountId: String(transfer.targetAccountId),
    state: transfer.state, initiatedBy: String(transfer.initiatedBy),
    acceptedBy: transfer.acceptedBy ? String(transfer.acceptedBy) : null,
    rejectedBy: transfer.rejectedBy ? String(transfer.rejectedBy) : null,
    events: transfer.events.map((event) => ({ type: event.type, actorUserId: String(event.actorUserId), accountId: String(event.accountId), at: event.at })),
    createdAt: transfer.createdAt, updatedAt: transfer.updatedAt,
  };
}

async function initiateTransfer({ sourceContext, user, targetAccountId, propertyId, key }) {
  requireOwner(sourceContext, user);
  key = idempotencyKey(key);
  await assertTransferIndexesReady();
  if (!isValidObjectId(targetAccountId) || !isValidObjectId(propertyId)) throw new TransferError(400, "VALIDATION_ERROR", "Property and target account IDs must be valid.");
  const target = await mongoose.model("AgentAccount").findById(targetAccountId);
  if (!target || String(target._id) === String(sourceContext.account._id) || target.status !== "active") throw new TransferError(404, "TRANSFER_TARGET_NOT_FOUND", "Target account is unavailable.");
  const existing = await PropertyTransfer.findOne({ sourceAccountId: sourceContext.account._id, idempotencyKey: key });
  if (existing) {
    if (String(existing.propertyId) === String(propertyId) && String(existing.targetAccountId) === String(target._id)) return { transfer: existing, replayed: true };
    throw new TransferError(409, "IDEMPOTENCY_KEY_REUSED", "This transfer key was used for a different request.");
  }

  const session = await mongoose.startSession();
  let transfer;
  try {
    await session.withTransaction(async () => {
      const source = await mongoose.model("AgentAccount").findOne({ _id: sourceContext.account._id, ownerUserId: user._id, status: "active" }).session(session);
      const freshTarget = await mongoose.model("AgentAccount").findOne({ _id: target._id, status: "active" }).session(session);
      if (!source || !freshTarget) throw new TransferError(403, "TRANSFER_FORBIDDEN", "Transfer account ownership is no longer valid.");
      let property = await Property.findOne({ _id: propertyId, ...buildAccountOwnershipFilter(sourceContext.account) }).session(session);
      if (!property) throw new TransferError(404, "PROPERTY_NOT_FOUND", "Property not found in the source account.");
      if (!property.accountId) {
        if (sourceContext.account.type !== "personal" || String(property.agent) !== String(sourceContext.account.ownerUserId)) throw new TransferError(403, "TRANSFER_FORBIDDEN", "Legacy property ownership could not be verified.");
        const attached = await Property.updateOne({ _id: property._id, accountId: { $in: [null] }, agent: sourceContext.account.ownerUserId }, { $set: { accountId: sourceContext.account._id } }, { session });
        if (attached.modifiedCount !== 1) throw new TransferError(409, "TRANSFER_STATE_CONFLICT", "Property ownership changed during transfer initiation.");
        property.accountId = sourceContext.account._id;
      }
      if (property.status !== "approved" || property.archivedAt || !["available", "sold", "rented"].includes(property.availability)) throw new TransferError(409, "TRANSFER_STATE_CONFLICT", "Only approved, non-archived properties can be transferred.");
      const pending = await PropertyTransfer.findOne({ propertyId: property._id, state: "awaiting_target_acceptance" }).session(session);
      if (pending) throw new TransferError(409, "TRANSFER_STATE_CONFLICT", "A transfer is already pending for this property.");
      const now = new Date();
      [transfer] = await PropertyTransfer.create([{
        propertyId: property._id, sourceAccountId: sourceContext.account._id, targetAccountId: target._id,
        initiatedBy: user._id, state: "awaiting_target_acceptance", version: 0, idempotencyKey: key,
        events: [{ type: "initiated", actorUserId: user._id, accountId: sourceContext.account._id, at: now }],
      }], { session });
    });
    return { transfer, replayed: false };
  } catch (error) {
    if (error?.code === 11000) {
      const raced = await PropertyTransfer.findOne({ sourceAccountId: sourceContext.account._id, idempotencyKey: key });
      if (raced && String(raced.propertyId) === String(propertyId) && String(raced.targetAccountId) === String(target._id)) return { transfer: raced, replayed: true };
      if (raced) throw new TransferError(409, "IDEMPOTENCY_KEY_REUSED", "This transfer key was used for a different request.");
    }
    throw error;
  } finally { await session.endSession(); }
}

async function acceptTransfer({ transferId, targetContext, user }) {
  requireOwner(targetContext, user);
  if (!isValidObjectId(transferId)) throw new TransferError(400, "VALIDATION_ERROR", "Transfer ID is invalid.");
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const transfer = await PropertyTransfer.findOne({ _id: transferId, targetAccountId: targetContext.account._id }).session(session);
      if (!transfer) throw new TransferError(404, "TRANSFER_NOT_FOUND", "Transfer request not found.");
      if (transfer.state === "completed") { result = transfer; return; }
      if (transfer.state !== "awaiting_target_acceptance") throw new TransferError(409, "TRANSFER_STATE_CONFLICT", "Transfer is no longer awaiting acceptance.");
      const source = await mongoose.model("AgentAccount").findOne({ _id: transfer.sourceAccountId, status: "active" }).session(session);
      const target = await mongoose.model("AgentAccount").findOne({ _id: transfer.targetAccountId, status: "active" }).session(session);
      if (!source || !target || String(source.ownerUserId) !== String(transfer.initiatedBy) || String(target.ownerUserId) !== String(user._id)) throw new TransferError(403, "TRANSFER_FORBIDDEN", "Transfer account ownership is no longer valid.");
      const property = await Property.findOne({ _id: transfer.propertyId, accountId: transfer.sourceAccountId, status: "approved", archivedAt: null, availability: { $in: ["available", "sold", "rented"] } }).select("+financialVersion").session(session);
      if (!property) throw new TransferError(409, "TRANSFER_STATE_CONFLICT", "Property eligibility or source ownership changed.");
      const updated = await Property.updateOne(
        { _id: property._id, accountId: transfer.sourceAccountId, archivedAt: null, financialVersion: property.financialVersion },
        { $set: { accountId: transfer.targetAccountId }, $inc: { financialVersion: 1 } },
        { session },
      );
      if (updated.modifiedCount !== 1) throw new TransferError(409, "TRANSFER_STATE_CONFLICT", "Property ownership changed during acceptance.");
      const now = new Date();
      transfer.acceptedBy = user._id;
      transfer.state = "completed";
      transfer.version += 1;
      transfer.events.push({ type: "accepted", actorUserId: user._id, accountId: targetContext.account._id, at: now });
      transfer.events.push({ type: "completed", actorUserId: user._id, accountId: targetContext.account._id, at: now });
      await transfer.save({ session });
      result = transfer;
    });
    return result;
  } finally { await session.endSession(); }
}

async function rejectTransfer({ transferId, targetContext, user }) {
  requireOwner(targetContext, user);
  if (!isValidObjectId(transferId)) throw new TransferError(400, "VALIDATION_ERROR", "Transfer ID is invalid.");
  const now = new Date();
  const transfer = await PropertyTransfer.findOneAndUpdate(
    { _id: transferId, targetAccountId: targetContext.account._id, state: "awaiting_target_acceptance", version: 0 },
    { $set: { state: "rejected", rejectedBy: user._id }, $inc: { version: 1 }, $push: { events: { type: "rejected", actorUserId: user._id, accountId: targetContext.account._id, at: now } } },
    { new: true },
  );
  if (!transfer) throw new TransferError(409, "TRANSFER_STATE_CONFLICT", "Transfer is no longer awaiting acceptance.");
  return transfer;
}

async function getTransfer({ transferId, context, user }) {
  requireOwner(context, user);
  if (!isValidObjectId(transferId)) throw new TransferError(400, "VALIDATION_ERROR", "Transfer ID is invalid.");
  const transfer = await PropertyTransfer.findOne({ _id: transferId, $or: [{ sourceAccountId: context.account._id }, { targetAccountId: context.account._id }] });
  if (!transfer) throw new TransferError(404, "TRANSFER_NOT_FOUND", "Transfer request not found.");
  return transfer;
}

module.exports = { TransferError, acceptTransfer, assertTransferIndexesReady, getTransfer, idempotencyKey, initiateTransfer, rejectTransfer, serialize };
