const mongoose = require("mongoose");

const financialTransactionSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: [
        "platform_commission",
        "subscription",
        "service_fee",
        "buyer_payment",
        "seller_payout",
        "refund",
      ],
      required: true,
      index: true,
    },

    amount: {
      type: Number,
      required: true,
      min: [0.01, "Transaction amount must be greater than zero."],
      max: [100000000000, "Transaction amount is too large."],
      validate: {
        validator(value) {
          return (
            Number.isFinite(value) &&
            Math.abs(value * 100 - Math.round(value * 100)) < 0.000001
          );
        },
        message: "Amount can have a maximum of two decimal places.",
      },
    },

    currency: {
      type: String,
      enum: ["USD"],
      default: "USD",
      immutable: true,
    },

    status: {
      type: String,
      enum: ["pending", "verified", "rejected"],
      default: "pending",
      index: true,
    },

    payer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    payee: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    property: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Property",
      default: null,
    },

    originalTransaction: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "FinancialTransaction",
      default: null,
    },

    // Internal version counter used to serialize concurrent refund verification.
    refundVerificationVersion: {
      type: Number,
      default: 0,
      min: 0,
      select: false,
    },

    paymentDate: {
      type: Date,
      required: true,
      default: Date.now,
    },

    reference: {
      type: String,
      trim: true,
      maxlength: 120,
      default: "",
    },

    description: {
      type: String,
      trim: true,
      required: [true, "Transaction description is required."],
      minlength: 3,
      maxlength: 1000,
    },

    recordedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      immutable: true,
    },

    verifiedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    verifiedAt: {
      type: Date,
      default: null,
    },

    rejectionReason: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: "",
    },
  },
  {
    timestamps: true,
  },
);

financialTransactionSchema.pre("validate", function () {
  if (this.type === "refund" && !this.originalTransaction) {
    this.invalidate(
      "originalTransaction",
      "A refund must reference its original transaction.",
    );
  }

  if (this.type !== "refund" && this.originalTransaction) {
    this.invalidate(
      "originalTransaction",
      "Only refunds can reference an original transaction.",
    );
  }

  if (this.status === "verified") {
    if (!this.verifiedBy || !this.verifiedAt) {
      this.invalidate(
        "verifiedBy",
        "Verified transactions require verification details.",
      );
    }
  } else {
    this.verifiedBy = null;
    this.verifiedAt = null;
  }

  if (this.status !== "rejected") {
    this.rejectionReason = "";
  }
});

financialTransactionSchema.index({
  status: 1,
  paymentDate: -1,
});

financialTransactionSchema.index({
  type: 1,
  status: 1,
  paymentDate: -1,
});

financialTransactionSchema.index({
  recordedBy: 1,
  createdAt: -1,
});

module.exports = mongoose.model(
  "FinancialTransaction",
  financialTransactionSchema,
);
