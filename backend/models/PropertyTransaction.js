const mongoose = require("mongoose");
const { serializeFinancialCentsFields } = require("../utils/financialSerialization");

const MAX_AMOUNT_CENTS = 10_000_000_000_000n;
const PAYMENT_METHODS = ["ZAAD", "eDahab", "Bank Account", "Cash"];
const RECORD_TYPES = ["payment", "adjustment", "refund"];

function exactBigInt(value) {
  if (typeof value !== "bigint") {
    throw new TypeError("amountCents must be supplied as a BigInt.");
  }
  return value;
}

function isValidDateOnly(value) {
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12) return false;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysPerMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day >= 1 && day <= daysPerMonth[month - 1];
}

function isValidRentalPeriod(value) {
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  return Boolean(match && Number(match[1]) >= 1 && Number(match[2]) >= 1 && Number(match[2]) <= 12);
}

function cleanText(value) {
  if (typeof value !== "string") return value;
  return value.replace(/\r\n?/g, "\n").trim();
}

function trimIdempotencyAsciiSpaces(value) {
  return typeof value === "string" ? value.replace(/^ +| +$/g, "") : value;
}

function validPlainText(value, maxLength, minLength = 0) {
  if (typeof value !== "string") return false;
  const normalized = cleanText(value);
  const codePoints = Array.from(normalized).length;
  return codePoints >= minLength && codePoints <= maxLength && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u.test(normalized);
}

const propertyTransactionSchema = new mongoose.Schema({
  accountId: { type: mongoose.Schema.Types.ObjectId, ref: "AgentAccount", required: true, immutable: true },
  propertyId: { type: mongoose.Schema.Types.ObjectId, ref: "Property", required: true, immutable: true },
  recordType: { type: String, enum: RECORD_TYPES, required: true, immutable: true },
  amountCents: {
    type: mongoose.Schema.Types.BigInt,
    required: true,
    immutable: true,
    set: exactBigInt,
    validate: {
      validator(value) {
        if (typeof value !== "bigint" || value < -MAX_AMOUNT_CENTS || value > MAX_AMOUNT_CENTS) return false;
        if (this.recordType === "adjustment") return value !== 0n;
        return value > 0n;
      },
      message: "amountCents must be a non-zero integer within the supported USD-cent range and sign rules.",
    },
  },
  currency: { type: String, enum: ["USD"], required: true, immutable: true },
  recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  idempotencyKey: {
    type: String,
    required: true,
    immutable: true,
    set: trimIdempotencyAsciiSpaces,
    minlength: 8,
    maxlength: 128,
    validate: { validator: (value) => /^[\x20-\x7e]{8,128}$/.test(value), message: "Invalid idempotency key." },
  },
  requestHash: {
    type: String,
    required: true,
    immutable: true,
    validate: { validator: (value) => /^[a-f0-9]{64}$/.test(value), message: "requestHash must be a lowercase SHA-256 hash." },
  },
  reference: {
    type: String,
    default: "",
    immutable: true,
    set: cleanText,
    validate: { validator: (value) => validPlainText(value, 120), message: "Invalid transaction reference." },
  },
  notes: {
    type: String,
    default: "",
    immutable: true,
    set: cleanText,
    validate: { validator: (value) => validPlainText(value, 1000), message: "Invalid transaction notes." },
  },

  // Payment-only fields.
  transactionType: { type: String, enum: ["sale", "rent"], immutable: true },
  paymentMethod: { type: String, enum: PAYMENT_METHODS, immutable: true },
  paymentDate: { type: String, immutable: true, validate: { validator: isValidDateOnly, message: "paymentDate must be a valid YYYY-MM-DD date." } },
  rentalPeriod: { type: String, default: null, immutable: true, validate: { validator: (value) => value == null || isValidRentalPeriod(value), message: "rentalPeriod must use YYYY-MM." } },
  status: { type: String, enum: ["confirmed"], immutable: true },
  // Internal compare-and-set serialization point for refund transactions.
  refundVersion: {
    type: Number,
    default() { return this.recordType === "payment" ? 0 : undefined; },
    min: 0,
    max: Number.MAX_SAFE_INTEGER,
    select: false,
  },

  // Adjustment/refund-only fields. This is always a direct payment reference.
  originalPaymentId: { type: mongoose.Schema.Types.ObjectId, ref: "PropertyTransaction", immutable: true },
  adjustmentDate: { type: String, immutable: true, validate: { validator: (value) => value == null || isValidDateOnly(value), message: "adjustmentDate must be a valid YYYY-MM-DD date." } },
  refundDate: { type: String, immutable: true, validate: { validator: (value) => value == null || isValidDateOnly(value), message: "refundDate must be a valid YYYY-MM-DD date." } },
  reason: {
    type: String,
    default: undefined,
    immutable: true,
    set: cleanText,
    validate: { validator: (value) => validPlainText(value, 1000, 3), message: "reason must contain 3 to 1000 valid characters." },
  },
}, {
  timestamps: true,
  autoIndex: false,
  strict: "throw",
  toJSON: {
    transform(_doc, output) {
      delete output.refundVersion;
      return serializeFinancialCentsFields(output);
    },
  },
});

propertyTransactionSchema.pre("save", function blockRefundVersionDocumentWrites() {
  if (!this.isNew && this.isModified("refundVersion")) {
    throw new Error("Refund serialization metadata can only be changed by the guarded refund transaction method.");
  }
});

propertyTransactionSchema.pre("validate", async function validateRecordShape() {
  const fail = (path, message) => this.invalidate(path, message);
  if (!RECORD_TYPES.includes(this.recordType)) return;

  if (this.recordType === "payment") {
    if (!this.transactionType) fail("transactionType", "transactionType is required for payments.");
    if (!this.paymentMethod) fail("paymentMethod", "paymentMethod is required for payments.");
    if (!this.paymentDate) fail("paymentDate", "paymentDate is required for payments.");
    if (this.status !== "confirmed") fail("status", "Payments must be confirmed when recorded.");
    if (this.rentalPeriod != null && this.transactionType !== "rent") fail("rentalPeriod", "rentalPeriod is only allowed for rent payments.");
    if (this.originalPaymentId != null || this.adjustmentDate != null || this.refundDate != null || this.reason != null) {
      fail("recordType", "Payment records cannot contain adjustment or refund fields.");
    }
    return;
  }

  if (!this.originalPaymentId) fail("originalPaymentId", "An original payment reference is required.");
  if (!this.reason) fail("reason", "A reason is required.");
  if (this.transactionType != null || this.paymentDate != null || this.rentalPeriod != null || this.status != null) {
    fail("recordType", "Adjustments and refunds cannot contain payment-only fields.");
  }

  if (this.recordType === "adjustment") {
    if (!this.adjustmentDate) fail("adjustmentDate", "adjustmentDate is required for adjustments.");
    if (this.paymentMethod != null || this.refundDate != null) fail("recordType", "Adjustment records cannot contain refund fields.");
  } else {
    if (!this.refundDate) fail("refundDate", "refundDate is required for refunds.");
    if (!this.paymentMethod) fail("paymentMethod", "paymentMethod is required for refunds.");
    if (this.adjustmentDate != null) fail("recordType", "Refund records cannot contain adjustment fields.");
  }

  if (this.originalPaymentId && this.accountId && this.propertyId) {
    const originalPayment = await this.constructor.findOne({
      _id: this.originalPaymentId,
      accountId: this.accountId,
      propertyId: this.propertyId,
      recordType: "payment",
    }).select("_id");
    if (!originalPayment) fail("originalPaymentId", "Original payment must belong to the same account and property.");
  }
});

propertyTransactionSchema.index({ accountId: 1, idempotencyKey: 1 }, { unique: true, name: "uniq_account_idempotency" });
propertyTransactionSchema.index({ accountId: 1, paymentDate: -1, _id: -1 }, { name: "account_payment_date" });
propertyTransactionSchema.index({ accountId: 1, transactionType: 1, currency: 1, paymentDate: -1 }, { name: "account_revenue_type_date" });
propertyTransactionSchema.index({ accountId: 1, propertyId: 1, createdAt: -1, _id: -1 }, { name: "account_property_history" });
propertyTransactionSchema.index({ accountId: 1, originalPaymentId: 1, recordType: 1 }, { name: "account_original_record_type" });

const immutableOperation = function rejectMutation() {
  throw new Error("Property transaction history is immutable.");
};
const REFUND_VERSION_WRITE_OPTION = "__propertyTransactionRefundVersionWrite";

function isGuardedRefundVersionUpdate(query) {
  const options = query.getOptions();
  const update = query.getUpdate();
  const filter = query.getFilter();
  const increments = update?.$inc;
  const guarded = options[REFUND_VERSION_WRITE_OPTION] === true &&
    Object.keys(update || {}).length === 1 && Object.keys(increments || {}).length === 1 &&
    increments.refundVersion === 1 && Object.keys(filter || {}).sort().join(",") === "_id,accountId,recordType,status" &&
    filter.recordType === "payment" && filter.status === "confirmed";
  if (guarded) {
    delete options[REFUND_VERSION_WRITE_OPTION];
    query.setOptions(options);
  }
  return guarded;
}

// These hooks protect supported Mongoose model operations only. Direct PropertyTransaction.collection writes
// bypass Mongoose middleware, validation, casting, and immutability; application code must not use that API.
for (const operation of ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete", "findOneAndRemove", "bulkWrite"]) {
  propertyTransactionSchema.pre(operation, function protectImmutableHistory() {
    if (operation === "findOneAndUpdate" && isGuardedRefundVersionUpdate(this)) return;
    return immutableOperation();
  });
}
propertyTransactionSchema.pre("deleteOne", { document: true, query: false }, immutableOperation);

propertyTransactionSchema.statics.bumpRefundVersion = function bumpRefundVersion({ accountId, paymentId, session }) {
  if (!session || !session.inTransaction()) {
    throw new Error("Refund serialization requires an active MongoDB transaction.");
  }
  const query = this.findOneAndUpdate({
    _id: paymentId,
    accountId,
    recordType: "payment",
    status: "confirmed",
  }, { $inc: { refundVersion: 1 } }, { returnDocument: "after", session, timestamps: false });
  query.setOptions({ [REFUND_VERSION_WRITE_OPTION]: true });
  return query;
};

const PropertyTransaction = mongoose.model("PropertyTransaction", propertyTransactionSchema);

module.exports = PropertyTransaction;
module.exports.MAX_AMOUNT_CENTS = MAX_AMOUNT_CENTS;
module.exports.PAYMENT_METHODS = PAYMENT_METHODS;
module.exports.RECORD_TYPES = RECORD_TYPES;
module.exports.isValidDateOnly = isValidDateOnly;
module.exports.isValidRentalPeriod = isValidRentalPeriod;
