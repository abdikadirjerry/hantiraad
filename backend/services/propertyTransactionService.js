const crypto = require("node:crypto");
const mongoose = require("mongoose");

const Property = require("../models/Property");
const PropertyTransaction = require("../models/PropertyTransaction");
const { buildAccountOwnershipFilter } = require("./entitlementService");
const { isValidObjectId } = require("../utils/validators");
const { serializeFinancialCentsFields } = require("../utils/financialSerialization");
const { REQUIRED_TRANSACTION_IDEMPOTENCY_INDEX, matchesIndex } = require("../utils/indexDefinition");

const MAX_AMOUNT_CENTS = PropertyTransaction.MAX_AMOUNT_CENTS;
const PAYMENT_METHODS = PropertyTransaction.PAYMENT_METHODS;
const PAYMENT_BODY_FIELDS = new Set([
  "propertyId",
  "transactionType",
  "amountCents",
  "currency",
  "paymentMethod",
  "paymentDate",
  "rentalPeriod",
  "reference",
  "notes",
]);
const QUERY_FIELDS = new Set(["accountId", "page", "limit", "propertyId", "paymentMethod", "transactionType", "fromDate", "toDate"]);
const ADJUSTMENT_BODY_FIELDS = new Set(["amountCents", "adjustmentDate", "reason", "reference", "notes"]);
const REFUND_BODY_FIELDS = new Set(["amountCents", "refundDate", "paymentMethod", "reason", "reference", "notes"]);
const MAX_TRANSACTION_ATTEMPTS = 4;

class PropertyTransactionApiError extends Error {
  constructor(status, code, message, errors = undefined) {
    super(message);
    this.name = "PropertyTransactionApiError";
    this.status = status;
    this.code = code;
    this.errors = errors;
  }
}

function validationError(message, errors = undefined) {
  return new PropertyTransactionApiError(400, "VALIDATION_ERROR", message, errors);
}

function parseAmountCents(value) {
  if (typeof value !== "string" || value.length > 15 || !/^(?:0|[1-9]\d*|-[1-9]\d*)$/.test(value)) {
    throw validationError("amountCents must be a canonical integer-cent string.");
  }
  const amountCents = BigInt(value);
  if (amountCents <= 0n || amountCents > MAX_AMOUNT_CENTS) {
    throw validationError("Payment amount must be positive and within the supported USD-cent range.");
  }
  return amountCents;
}

function normalizeOptionalText(value, field, maxLength) {
  if (value === undefined) return "";
  if (typeof value !== "string") throw validationError(`${field} must be a string when provided.`);
  const normalized = value.replace(/\r\n?/g, "\n").trim();
  const codePoints = Array.from(normalized).length;
  if (codePoints > maxLength || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u.test(normalized)) {
    throw validationError(`${field} is invalid or exceeds its allowed length.`);
  }
  return normalized;
}

function normalizeIdempotencyKey(value) {
  if (typeof value !== "string") throw validationError("Idempotency-Key header is required.");
  if (/[^\x20-\x7e]/.test(value)) {
    throw validationError("Idempotency-Key must contain printable ASCII characters only.");
  }
  const key = value.replace(/^ +| +$/g, "");
  if (key.length < 8 || key.length > 128 || !/^[\x20-\x7e]+$/.test(key)) {
    throw validationError("Idempotency-Key must contain 8 to 128 printable ASCII characters.");
  }
  return key;
}

function canonicalPaymentInput(body, accountId) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw validationError("A JSON object is required.");
  }
  const unexpected = Object.keys(body).filter((key) => !PAYMENT_BODY_FIELDS.has(key));
  if (unexpected.length > 0) {
    throw validationError("The request contains fields that are not accepted for Payment creation.", { fields: unexpected });
  }
  if (!isValidObjectId(body.propertyId)) throw validationError("propertyId must be a valid property ID.");
  if (body.transactionType !== "sale" && body.transactionType !== "rent") {
    throw validationError("transactionType must be sale or rent.");
  }
  if (body.currency !== "USD") throw validationError("currency must be USD.");
  if (!PAYMENT_METHODS.includes(body.paymentMethod)) throw validationError("paymentMethod is invalid.");
  if (!PropertyTransaction.isValidDateOnly(body.paymentDate)) {
    throw validationError("paymentDate must be a valid YYYY-MM-DD date.");
  }
  let rentalPeriod = null;
  if (body.rentalPeriod !== undefined && body.rentalPeriod !== null) {
    if (body.transactionType !== "rent" || !PropertyTransaction.isValidRentalPeriod(body.rentalPeriod)) {
      throw validationError("rentalPeriod is allowed only for rent and must use YYYY-MM.");
    }
    rentalPeriod = body.rentalPeriod;
  }
  const amountCents = parseAmountCents(body.amountCents);
  const reference = normalizeOptionalText(body.reference, "reference", 120);
  const notes = normalizeOptionalText(body.notes, "notes", 1000);
  return {
    accountId: String(accountId),
    propertyId: String(new mongoose.Types.ObjectId(body.propertyId)),
    recordType: "payment",
    transactionType: body.transactionType,
    amountCents,
    currency: "USD",
    paymentMethod: body.paymentMethod,
    paymentDate: body.paymentDate,
    rentalPeriod,
    reference,
    notes,
  };
}

function requestHashForPayment(input) {
  const canonical = {
    recordType: input.recordType,
    accountId: input.accountId,
    propertyId: input.propertyId,
    transactionType: input.transactionType,
    amountCents: input.amountCents.toString(10),
    currency: input.currency,
    paymentMethod: input.paymentMethod,
    paymentDate: input.paymentDate,
    rentalPeriod: input.rentalPeriod,
    reference: input.reference,
    notes: input.notes,
  };
  return crypto.createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

function serializePayment(payment) {
  return serializeFinancialCentsFields({
    id: String(payment._id),
    accountId: String(payment.accountId),
    propertyId: String(payment.propertyId),
    recordType: payment.recordType,
    transactionType: payment.transactionType,
    amountCents: payment.amountCents,
    currency: payment.currency,
    paymentMethod: payment.paymentMethod,
    paymentDate: payment.paymentDate,
    rentalPeriod: payment.rentalPeriod,
    status: payment.status,
    recordedBy: String(payment.recordedBy),
    reference: payment.reference,
    notes: payment.notes,
    createdAt: payment.createdAt,
    updatedAt: payment.updatedAt,
  });
}

function isUniqueIdempotencyIndex(index) {
  return matchesIndex(index, REQUIRED_TRANSACTION_IDEMPOTENCY_INDEX);
}

async function assertIdempotencyIndexReady() {
  try {
    const indexes = await PropertyTransaction.collection.indexes();
    if (indexes.some(isUniqueIdempotencyIndex)) return;
  } catch {
    // No writes are allowed if index state cannot be inspected.
  }
  throw new PropertyTransactionApiError(
    503,
    "PAYMENT_STORAGE_UNAVAILABLE",
    "Payment creation is unavailable because required storage safeguards are not ready.",
  );
}

function replayOrConflict(existing, requestHash, recordType = "payment") {
  if (existing?.recordType === recordType && existing.requestHash === requestHash) {
    return { payment: existing, replayed: true };
  }
  throw new PropertyTransactionApiError(
    409,
    "IDEMPOTENCY_KEY_REUSED",
    "This idempotency key was already used with a different request.",
  );
}

function parseSignedAdjustmentCents(value) {
  if (typeof value !== "string" || value.length > 15 || !/^(?:[1-9]\d*|-[1-9]\d*)$/.test(value)) {
    throw validationError("amountCents must be a canonical non-zero integer-cent string.");
  }
  const amountCents = BigInt(value);
  if (amountCents < -MAX_AMOUNT_CENTS || amountCents > MAX_AMOUNT_CENTS) {
    throw validationError("Adjustment amount exceeds the supported USD-cent range.");
  }
  return amountCents;
}

function canonicalChildInput({ recordType, accountId, paymentId, body }) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw validationError("A JSON object is required.");
  const allowed = recordType === "adjustment" ? ADJUSTMENT_BODY_FIELDS : REFUND_BODY_FIELDS;
  const unexpected = Object.keys(body).filter((key) => !allowed.has(key));
  if (unexpected.length) throw validationError("The request contains fields that are not accepted.", { fields: unexpected });

  const amountCents = recordType === "adjustment" ? parseSignedAdjustmentCents(body.amountCents) : parseAmountCents(body.amountCents);
  const dateField = recordType === "adjustment" ? "adjustmentDate" : "refundDate";
  if (!PropertyTransaction.isValidDateOnly(body[dateField])) throw validationError(`${dateField} must be a valid YYYY-MM-DD date.`);
  if (typeof body.reason !== "string" || !validReason(body.reason)) throw validationError("reason must contain 3 to 1000 valid characters.");
  const paymentMethod = recordType === "refund" ? body.paymentMethod : undefined;
  if (recordType === "refund" && !PAYMENT_METHODS.includes(paymentMethod)) throw validationError("paymentMethod is invalid.");
  return {
    accountId: String(accountId),
    originalPaymentId: String(new mongoose.Types.ObjectId(paymentId)),
    recordType,
    amountCents,
    currency: "USD",
    [dateField]: body[dateField],
    ...(paymentMethod ? { paymentMethod } : {}),
    reason: normalizeOptionalText(body.reason, "reason", 1000),
    reference: normalizeOptionalText(body.reference, "reference", 120),
    notes: normalizeOptionalText(body.notes, "notes", 1000),
  };
}

function validReason(value) {
  const normalized = value.replace(/\r\n?/g, "\n").trim();
  return Array.from(normalized).length >= 3 && Array.from(normalized).length <= 1000 &&
    !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u.test(normalized);
}

function requestHashForChild(input) {
  return crypto.createHash("sha256").update(JSON.stringify({
    accountId: input.accountId,
    originalPaymentId: input.originalPaymentId,
    recordType: input.recordType,
    amountCents: input.amountCents.toString(10),
    currency: input.currency,
    adjustmentDate: input.adjustmentDate ?? null,
    refundDate: input.refundDate ?? null,
    paymentMethod: input.paymentMethod ?? null,
    reason: input.reason,
    reference: input.reference,
    notes: input.notes,
  })).digest("hex");
}

function serializePropertyTransaction(record) {
  const result = {
    id: String(record._id),
    accountId: String(record.accountId),
    propertyId: String(record.propertyId),
    recordType: record.recordType,
    originalPaymentId: String(record.originalPaymentId),
    amountCents: record.amountCents,
    currency: record.currency,
    recordedBy: String(record.recordedBy),
    reason: record.reason,
    reference: record.reference,
    notes: record.notes,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
  if (record.recordType === "adjustment") result.adjustmentDate = record.adjustmentDate;
  if (record.recordType === "refund") {
    result.refundDate = record.refundDate;
    result.paymentMethod = record.paymentMethod;
  }
  return serializeFinancialCentsFields(result);
}

function findIdempotentRecord(accountId, idempotencyKey) {
  return PropertyTransaction.findOne({ accountId, idempotencyKey });
}

async function findOriginalPayment(accountId, paymentId, session = null) {
  return PropertyTransaction.findOne({
    _id: paymentId,
    accountId,
    recordType: "payment",
    status: "confirmed",
  }).session(session);
}

async function claimActivePropertyForFinancialWrite(account, propertyId, session) {
  const property = await Property.findOneAndUpdate({
    $and: [buildAccountOwnershipFilter(account), { _id: propertyId, archivedAt: null }],
  }, { $inc: { financialVersion: 1 } }, { new: true, session }).select("_id");
  if (!property) throw new PropertyTransactionApiError(409, "PROPERTY_TRANSACTION_NOT_ALLOWED", "Archived or transferred properties cannot receive new financial records.");
}

async function createAdjustment({ account, user, paymentId, body, idempotencyHeader }) {
  if (!isValidObjectId(paymentId)) throw validationError("Invalid original Payment ID.");
  const idempotencyKey = normalizeIdempotencyKey(idempotencyHeader);
  const input = canonicalChildInput({ recordType: "adjustment", accountId: account._id, paymentId, body });
  const requestHash = requestHashForChild(input);
  await assertIdempotencyIndexReady();
  const existing = await findIdempotentRecord(account._id, idempotencyKey);
  if (existing) return { record: replayOrConflict(existing, requestHash, "adjustment").payment, replayed: true };

  const session = await mongoose.startSession();
  let record;
  let replayed = false;
  try {
    await session.withTransaction(async () => {
      const raced = await findIdempotentRecord(account._id, idempotencyKey).session(session);
      if (raced) { record = replayOrConflict(raced, requestHash, "adjustment").payment; replayed = true; return; }
      const originalPayment = await findOriginalPayment(account._id, new mongoose.Types.ObjectId(paymentId), session);
      if (!originalPayment) throw new PropertyTransactionApiError(404, "TRANSACTION_NOT_FOUND", "Original Payment not found.");
      await claimActivePropertyForFinancialWrite(account, originalPayment.propertyId, session);
      [record] = await PropertyTransaction.create([{
        accountId: account._id, propertyId: originalPayment.propertyId, recordType: "adjustment",
        amountCents: input.amountCents, currency: "USD", recordedBy: user._id, idempotencyKey, requestHash,
        originalPaymentId: originalPayment._id, adjustmentDate: input.adjustmentDate, reason: input.reason,
        reference: input.reference, notes: input.notes,
      }], { session });
    });
    return { record, replayed };
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const raced = await findIdempotentRecord(account._id, idempotencyKey);
    if (!raced) throw error;
    return { record: replayOrConflict(raced, requestHash, "adjustment").payment, replayed: true };
  } finally { await session.endSession(); }
}

function hasErrorLabel(error, label) {
  return typeof error?.hasErrorLabel === "function" && error.hasErrorLabel(label);
}

async function commitRefundTransaction(session) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await session.commitTransaction();
      return;
    } catch (error) {
      if (!hasErrorLabel(error, "UnknownTransactionCommitResult") || attempt === 2) throw error;
    }
  }
}

async function createRefund({ account, user, paymentId, body, idempotencyHeader }) {
  if (!isValidObjectId(paymentId)) throw validationError("Invalid original Payment ID.");
  const idempotencyKey = normalizeIdempotencyKey(idempotencyHeader);
  const input = canonicalChildInput({ recordType: "refund", accountId: account._id, paymentId, body });
  const requestHash = requestHashForChild(input);
  await assertIdempotencyIndexReady();
  const existing = await findIdempotentRecord(account._id, idempotencyKey);
  if (existing) return { record: replayOrConflict(existing, requestHash, "refund").payment, replayed: true };

  for (let attempt = 0; attempt < MAX_TRANSACTION_ATTEMPTS; attempt += 1) {
    const session = await mongoose.startSession();
    try {
      session.startTransaction();
      const raced = await findIdempotentRecord(account._id, idempotencyKey).session(session);
      if (raced) {
        await session.abortTransaction();
        return { record: replayOrConflict(raced, requestHash, "refund").payment, replayed: true };
      }

      const originalPayment = await findOriginalPayment(account._id, new mongoose.Types.ObjectId(paymentId), session);
      if (!originalPayment) throw new PropertyTransactionApiError(404, "TRANSACTION_NOT_FOUND", "Original Payment not found.");
      await claimActivePropertyForFinancialWrite(account, originalPayment.propertyId, session);
      const lock = await PropertyTransaction.bumpRefundVersion({ accountId: account._id, paymentId: originalPayment._id, session });
      if (!lock) throw new PropertyTransactionApiError(404, "TRANSACTION_NOT_FOUND", "Original Payment not found.");

      const previousRefunds = await PropertyTransaction.find({
        accountId: account._id,
        originalPaymentId: originalPayment._id,
        recordType: "refund",
      }).select("amountCents").session(session);
      const refundedCents = previousRefunds.reduce((total, refund) => total + refund.amountCents, 0n);
      const remainingCents = originalPayment.amountCents - refundedCents;
      if (input.amountCents > remainingCents) {
        throw new PropertyTransactionApiError(409, "REFUND_LIMIT_EXCEEDED", "Refund exceeds the remaining refundable balance.");
      }

      const [record] = await PropertyTransaction.create([{
        accountId: account._id,
        propertyId: originalPayment.propertyId,
        recordType: "refund",
        amountCents: input.amountCents,
        currency: "USD",
        recordedBy: user._id,
        idempotencyKey,
        requestHash,
        originalPaymentId: originalPayment._id,
        refundDate: input.refundDate,
        paymentMethod: input.paymentMethod,
        reason: input.reason,
        reference: input.reference,
        notes: input.notes,
      }], { session });
      await commitRefundTransaction(session);
      return { record, replayed: false };
    } catch (error) {
      if (session.inTransaction()) {
        try { await session.abortTransaction(); } catch { /* The server may already have aborted it. */ }
      }
      if (error?.code === 11000 || hasErrorLabel(error, "UnknownTransactionCommitResult")) {
        const raced = await findIdempotentRecord(account._id, idempotencyKey);
        if (raced) return { record: replayOrConflict(raced, requestHash, "refund").payment, replayed: true };
      }
      const retryable = hasErrorLabel(error, "TransientTransactionError") || error?.code === 112 || error?.code === 251;
      if (retryable && attempt + 1 < MAX_TRANSACTION_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, 10 * (attempt + 1)));
        continue;
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }
  throw new PropertyTransactionApiError(503, "REFUND_TRANSACTION_UNAVAILABLE", "Refund could not be safely completed. Please retry.");
}

async function getRelatedFinancialRecords({ account, paymentId, query }) {
  if (!isValidObjectId(paymentId)) throw validationError("Invalid original Payment ID.");
  const originalPayment = await findOriginalPayment(account._id, new mongoose.Types.ObjectId(paymentId));
  if (!originalPayment) throw new PropertyTransactionApiError(404, "TRANSACTION_NOT_FOUND", "Original Payment not found.");
  const { page, limit } = parseRelatedPage(query);
  const filter = {
    accountId: account._id,
    originalPaymentId: originalPayment._id,
    recordType: { $in: ["adjustment", "refund"] },
  };
  const [records, total] = await Promise.all([
    PropertyTransaction.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit),
    PropertyTransaction.countDocuments(filter),
  ]);
  const [refundTotal] = await PropertyTransaction.aggregate([
    { $match: { accountId: account._id, originalPaymentId: originalPayment._id, recordType: "refund", currency: "USD" } },
    { $group: { _id: null, amountCents: { $sum: { $toDecimal: "$amountCents" } } } },
  ]);
  const refunded = refundTotal?.amountCents == null ? 0n : BigInt(refundTotal.amountCents.toString());
  return {
    records: records.map(serializePropertyTransaction),
    refundableBalanceCents: (originalPayment.amountCents - refunded).toString(),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

function parseRelatedPage(query) {
  if (!query || Object.keys(query).some((key) => !["page", "limit"].includes(key))) throw validationError("Unsupported query parameter.");
  const page = parsePageValue(query.page, "page", 1, 10000);
  const limit = parsePageValue(query.limit, "limit", 25, 100);
  if ((page - 1) * limit > 1_000_000) throw validationError("Requested page is outside the allowed range.");
  return { page, limit };
}

async function getChildRecord({ account, recordId, recordType }) {
  if (!isValidObjectId(recordId)) throw validationError("Invalid transaction ID.");
  const record = await PropertyTransaction.findOne({ _id: recordId, accountId: account._id, recordType });
  if (!record) throw new PropertyTransactionApiError(404, "TRANSACTION_NOT_FOUND", "Transaction not found.");
  return serializePropertyTransaction(record);
}

async function createPayment({ account, user, body, idempotencyHeader }) {
  const idempotencyKey = normalizeIdempotencyKey(idempotencyHeader);
  const input = canonicalPaymentInput(body, account._id);
  const requestHash = requestHashForPayment(input);
  await assertIdempotencyIndexReady();

  const existing = await PropertyTransaction.findOne({
    accountId: account._id,
    idempotencyKey,
  });
  if (existing) return replayOrConflict(existing, requestHash);

  const session = await mongoose.startSession();
  let payment;
  let replayed = false;
  try {
    await session.withTransaction(async () => {
      const existingInTxn = await PropertyTransaction.findOne({ accountId: account._id, idempotencyKey }).session(session);
      if (existingInTxn) {
        payment = replayOrConflict(existingInTxn, requestHash).payment;
        replayed = true;
        return;
      }
      const property = await Property.findOne({
        $and: [buildAccountOwnershipFilter(account), { _id: new mongoose.Types.ObjectId(input.propertyId) }],
      }).session(session).select("_id accountId agent listingType propertyCategory status availability archivedAt");
      if (!property) throw new PropertyTransactionApiError(404, "PROPERTY_NOT_FOUND", "Property not found in this account.");
      if (property.archivedAt || property.status !== "approved" || !["available", "sold", "rented"].includes(property.availability)) {
        throw new PropertyTransactionApiError(409, "PROPERTY_TRANSACTION_NOT_ALLOWED", "This property is not eligible to receive a payment.");
      }
      if (property.listingType !== input.transactionType || (property.propertyCategory === "land" && input.transactionType !== "sale")) {
        throw new PropertyTransactionApiError(409, "PROPERTY_TRANSACTION_NOT_ALLOWED", "transactionType must match the property's listing type; land accepts sale payments only.");
      }
      const claimed = await Property.updateOne({
        $and: [buildAccountOwnershipFilter(account), { _id: property._id, archivedAt: null, status: "approved", availability: { $in: ["available", "sold", "rented"] } }],
      }, { $inc: { financialVersion: 1 } }, { session });
      if (claimed.modifiedCount !== 1) throw new PropertyTransactionApiError(409, "PROPERTY_TRANSACTION_NOT_ALLOWED", "The property changed or was archived before the Payment could be recorded.");
      [payment] = await PropertyTransaction.create([{
        accountId: account._id, propertyId: property._id, recordType: "payment",
        transactionType: input.transactionType, amountCents: input.amountCents, currency: input.currency,
        paymentMethod: input.paymentMethod, paymentDate: input.paymentDate, rentalPeriod: input.rentalPeriod,
        status: "confirmed", recordedBy: user._id, idempotencyKey, requestHash,
        reference: input.reference, notes: input.notes,
      }], { session });
    });
    return { payment, replayed };
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const raced = await PropertyTransaction.findOne({ accountId: account._id, idempotencyKey });
    if (!raced) throw error;
    return replayOrConflict(raced, requestHash);
  } finally { await session.endSession(); }
}

function parsePageValue(value, field, fallback, maximum) {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) {
    throw validationError(`${field} must be a positive integer.`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed > maximum) {
    throw validationError(`${field} exceeds the allowed range.`);
  }
  return parsed;
}

function buildListOptions(query, { propertyIdFromPath = null } = {}) {
  if (!query || typeof query !== "object" || Array.isArray(query)) throw validationError("Invalid query parameters.");
  const unexpected = Object.keys(query).filter((key) => !QUERY_FIELDS.has(key));
  if (unexpected.length > 0) throw validationError("Unsupported query parameter.", { fields: unexpected });

  const page = parsePageValue(query.page, "page", 1, 10000);
  const limit = parsePageValue(query.limit, "limit", 25, 100);
  if ((page - 1) * limit > 1_000_000) throw validationError("Requested page is outside the allowed range.");

  let propertyId = propertyIdFromPath;
  if (query.propertyId !== undefined) {
    if (propertyIdFromPath) throw validationError("propertyId must not be supplied both in the path and query.");
    if (!isValidObjectId(query.propertyId)) throw validationError("propertyId must be a valid property ID.");
    propertyId = query.propertyId;
  }
  if (propertyId && !isValidObjectId(String(propertyId))) throw validationError("propertyId must be a valid property ID.");

  if (query.transactionType !== undefined && !["sale", "rent"].includes(query.transactionType)) {
    throw validationError("transactionType is invalid.");
  }
  if (query.paymentMethod !== undefined && !PAYMENT_METHODS.includes(query.paymentMethod)) {
    throw validationError("paymentMethod is invalid.");
  }
  for (const field of ["fromDate", "toDate"]) {
    if (query[field] !== undefined && !PropertyTransaction.isValidDateOnly(query[field])) {
      throw validationError(`${field} must be a valid YYYY-MM-DD date.`);
    }
  }
  if (query.fromDate && query.toDate && query.fromDate > query.toDate) {
    throw validationError("fromDate must be on or before toDate.");
  }

  const filter = { recordType: "payment" };
  if (propertyId) filter.propertyId = new mongoose.Types.ObjectId(String(propertyId));
  if (query.transactionType !== undefined) filter.transactionType = query.transactionType;
  if (query.paymentMethod !== undefined) filter.paymentMethod = query.paymentMethod;
  if (query.fromDate || query.toDate) {
    filter.paymentDate = {};
    if (query.fromDate) filter.paymentDate.$gte = query.fromDate;
    if (query.toDate) filter.paymentDate.$lte = query.toDate;
  }
  return { filter, page, limit };
}

async function listPayments({ account, query, propertyIdFromPath = null }) {
  const { filter, page, limit } = buildListOptions(query, { propertyIdFromPath });
  filter.accountId = account._id;
  const [payments, total] = await Promise.all([
    PropertyTransaction.find(filter)
      .sort({ paymentDate: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    PropertyTransaction.countDocuments(filter),
  ]);
  return {
    payments: payments.map(serializePayment),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

async function getPayment({ account, paymentId }) {
  if (!isValidObjectId(paymentId)) throw validationError("Invalid transaction ID.");
  const payment = await PropertyTransaction.findOne({
    _id: new mongoose.Types.ObjectId(paymentId),
    accountId: account._id,
    recordType: "payment",
  });
  if (!payment) throw new PropertyTransactionApiError(404, "TRANSACTION_NOT_FOUND", "Payment not found.");
  return serializePayment(payment);
}

async function listPropertyPayments({ account, propertyId, query }) {
  if (!isValidObjectId(propertyId)) throw validationError("Invalid property ID.");
  const propertyObjectId = new mongoose.Types.ObjectId(propertyId);
  const historicalAccess = await PropertyTransaction.exists({ accountId: account._id, propertyId: propertyObjectId });
  if (!historicalAccess) {
    const property = await Property.findOne({ _id: propertyObjectId, ...buildAccountOwnershipFilter(account) }).select("_id");
    if (!property) throw new PropertyTransactionApiError(404, "PROPERTY_NOT_FOUND", "Property not found in this account.");
  }
  return listPayments({ account, query, propertyIdFromPath: propertyObjectId });
}

function isStorageUnavailable(error) {
  return [
    "MongoNetworkError",
    "MongoServerSelectionError",
    "MongoTopologyClosedError",
    "MongoNotConnectedError",
    "MongooseServerSelectionError",
  ].includes(error?.name);
}

async function getRevenueSummary(account) {
  const accountId = account._id;
  const [paymentRows, childRows] = await Promise.all([
    PropertyTransaction.aggregate([
      { $match: { accountId, recordType: "payment", status: "confirmed", currency: "USD" } },
      { $group: { _id: "$transactionType", grossPaymentsCents: { $sum: { $toDecimal: "$amountCents" } } } },
    ]),
    PropertyTransaction.aggregate([
      { $match: { accountId, recordType: { $in: ["adjustment", "refund"] }, currency: "USD" } },
      { $lookup: { from: PropertyTransaction.collection.name, let: { paymentId: "$originalPaymentId", tenant: "$accountId" }, pipeline: [
        { $match: { $expr: { $and: [{ $eq: ["$_id", "$$paymentId"] }, { $eq: ["$accountId", "$$tenant"] }, { $eq: ["$recordType", "payment"] }, { $eq: ["$status", "confirmed"] }] } } },
        { $project: { transactionType: 1 } },
      ], as: "originalPayment" } },
      { $unwind: "$originalPayment" },
      { $group: { _id: { transactionType: "$originalPayment.transactionType", recordType: "$recordType" }, amountCents: { $sum: { $toDecimal: "$amountCents" } } } },
    ]),
  ]);
  const zero = () => ({ grossPaymentsCents: 0n, adjustmentsCents: 0n, refundsCents: 0n });
  const totals = zero();
  const byType = { sale: zero(), rent: zero() };
  const asBigInt = (value) => {
    if (typeof value === "bigint") return value;
    if (value && typeof value.toBigInt === "function") return value.toBigInt();
    if (value && typeof value.toString === "function" && /^-?\d+$/.test(value.toString())) return BigInt(value.toString());
    if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
    if (typeof value === "string" && /^-?\d+$/.test(value)) return BigInt(value);
    throw new TypeError("Revenue aggregation returned an inexact monetary value.");
  };
  for (const row of paymentRows) {
    const cents = asBigInt(row.grossPaymentsCents);
    totals.grossPaymentsCents += cents;
    if (byType[row._id]) byType[row._id].grossPaymentsCents += cents;
  }
  for (const row of childRows) {
    const type = row._id.transactionType;
    const recordType = row._id.recordType;
    const field = recordType === "adjustment" ? "adjustmentsCents" : "refundsCents";
    const cents = asBigInt(row.amountCents);
    totals[field] += cents;
    if (byType[type]) byType[type][field] += cents;
  }
  const serialize = (value) => ({
    grossPaymentsCents: value.grossPaymentsCents.toString(),
    adjustmentsCents: value.adjustmentsCents.toString(),
    refundsCents: value.refundsCents.toString(),
    netRevenueCents: (value.grossPaymentsCents + value.adjustmentsCents - value.refundsCents).toString(),
  });
  return { ...serialize(totals), saleRevenue: serialize(byType.sale), rentRevenue: serialize(byType.rent) };
}

module.exports = {
  PropertyTransactionApiError,
  assertIdempotencyIndexReady,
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
  normalizeIdempotencyKey,
  serializePayment,
  serializePropertyTransaction,
};
