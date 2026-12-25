const express = require("express");
const mongoose = require("mongoose");

const FinancialTransaction = require("../models/FinancialTransaction");
const Property = require("../models/Property");
const User = require("../models/User");
const { protect, authorize } = require("../middleware/authMiddleware");
const {
  isValidObjectId,
  parseStrictInt,
  parseStrictIsoDate,
} = require("../utils/validators");

const router = express.Router();

router.use(protect, authorize("admin"));

const PLATFORM_REVENUE_TYPES = [
  "platform_commission",
  "subscription",
  "service_fee",
];

const TRANSACTION_TYPES = [
  ...PLATFORM_REVENUE_TYPES,
  "buyer_payment",
  "seller_payout",
  "refund",
];

const createRouteError = (message, statusCode) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

const getDateFilter = (query) => {
  const from = parseStrictIsoDate(query.from);
  const to = parseStrictIsoDate(query.to, true);

  if (query.from && !from) {
    return { error: "Invalid start date." };
  }

  if (query.to && !to) {
    return { error: "Invalid end date." };
  }

  if (from && to && from > to) {
    return { error: "Start date cannot be after end date." };
  }

  const paymentDate = {};

  if (from) paymentDate.$gte = from;
  if (to) paymentDate.$lte = to;

  return {
    filter: Object.keys(paymentDate).length ? { paymentDate } : {},
  };
};

const buildTransactionFilter = (query) => {
  const dateResult = getDateFilter(query);

  if (dateResult.error) return dateResult;

  const filter = {
    ...dateResult.filter,
  };

  // Explicitly trust the intentional MongoDB date operators.
  if (filter.paymentDate) {
    filter.paymentDate = mongoose.trusted(filter.paymentDate);
  }

  if (query.type) {
    if (!TRANSACTION_TYPES.includes(query.type)) {
      return { error: "Invalid transaction type." };
    }

    filter.type = query.type;
  }

  if (query.status) {
    if (!["pending", "verified", "rejected"].includes(query.status)) {
      return { error: "Invalid transaction status." };
    }

    filter.status = query.status;
  }

  return { filter };
};

// Create a manually recorded transaction.
router.post("/transactions", async (req, res, next) => {
  try {
    const {
      type,
      amount,
      payer,
      payee,
      property,
      originalTransaction,
      paymentDate,
      reference,
      description,
    } = req.body;

    if (!TRANSACTION_TYPES.includes(type)) {
      return res.status(400).json({
        code: "INVALID_TRANSACTION_ID", message: "Invalid transaction type.",
      });
    }

    const numericAmount = Number(amount);

    if (
      amount === undefined ||
      amount === null ||
      amount === "" ||
      !Number.isFinite(numericAmount) ||
      numericAmount <= 0 ||
      numericAmount > 100000000000 ||
      Math.abs(numericAmount * 100 - Math.round(numericAmount * 100)) > 0.000001
    ) {
      return res.status(400).json({
        code: "VALIDATION_ERROR", message: "Enter a valid amount with a maximum of two decimal places.",
      });
    }

    if (
      typeof description !== "string" ||
      description.trim().length < 3 ||
      description.trim().length > 1000
    ) {
      return res.status(400).json({
        code: "VALIDATION_ERROR", message: "Description must contain between 3 and 1000 characters.",
      });
    }

    const parsedPaymentDate =
      paymentDate !== undefined ? parseStrictIsoDate(paymentDate) : null;

    if (paymentDate !== undefined && !parsedPaymentDate) {
      return res.status(400).json({
        code: "VALIDATION_ERROR", message: "Invalid payment date.",
      });
    }

    if (
      reference !== undefined &&
      (typeof reference !== "string" || reference.trim().length > 120)
    ) {
      return res.status(400).json({
        code: "VALIDATION_ERROR", message: "Reference cannot exceed 120 characters.",
      });
    }

    for (const [field, value] of Object.entries({
      payer,
      payee,
      property,
      originalTransaction,
    })) {
      if (value && !isValidObjectId(value)) {
        return res.status(400).json({
          code: "INVALID_TRANSACTION_ID", message: `Invalid ${field} identifier.`,
        });
      }
    }

    if (type === "refund" && !originalTransaction) {
      return res.status(400).json({
        code: "VALIDATION_ERROR", message: "A refund must reference its original transaction.",
      });
    }

    if (type !== "refund" && originalTransaction) {
      return res.status(400).json({
        code: "VALIDATION_ERROR", message: "Only refunds can reference an original transaction.",
      });
    }

    if (originalTransaction) {
      const original = await FinancialTransaction.findById(originalTransaction);

      if (
        !original ||
        original.status !== "verified" ||
        !PLATFORM_REVENUE_TYPES.includes(original.type)
      ) {
        return res.status(400).json({
          code: "VALIDATION_ERROR", message:
            "Refunds must reference an existing verified platform revenue transaction.",
        });
      }

      const previousRefunds = await FinancialTransaction.aggregate([
        {
          $match: {
            originalTransaction: original._id,
            type: "refund",
            status: "verified",
          },
        },
        {
          $group: {
            _id: null,
            total: { $sum: "$amount" },
          },
        },
      ]);

      const refundedAmount = previousRefunds[0]?.total || 0;

      if (numericAmount + refundedAmount > original.amount + 0.000001) {
        return res.status(400).json({
          code: "VALIDATION_ERROR", message: "Total refunds cannot exceed the original transaction.",
        });
      }
    }

    if (property) {
      const propertyExists = await Property.exists({ _id: property });

      if (!propertyExists) {
        return res.status(404).json({
          code: "PROPERTY_NOT_FOUND", message: "Property not found.",
        });
      }
    }

    for (const [field, value] of Object.entries({ payer, payee })) {
      if (!value) continue;

      const userExists = await User.exists({ _id: value });

      if (!userExists) {
        return res.status(404).json({
          code: "NOT_FOUND", message: `${field === "payer" ? "Payer" : "Payee"} not found.`,
        });
      }
    }

    const transaction = await FinancialTransaction.create({
      type,
      amount: numericAmount,
      payer: payer || null,
      payee: payee || null,
      property: property || null,
      originalTransaction: originalTransaction || null,
      paymentDate: parsedPaymentDate || new Date(),
      reference: reference?.trim() || "",
      description: description.trim(),
      recordedBy: req.user._id,
      status: "pending",
    });

    return res.status(201).json({
      message: "Financial transaction recorded and awaiting verification.",
      transaction,
    });
  } catch (error) {
    return next(error);
  }
});

// List transactions with pagination and optional filters.
router.get("/transactions", async (req, res, next) => {
  try {
    const { filter, error } = buildTransactionFilter(req.query);

    if (error) {
      return res.status(400).json({ code: "VALIDATION_ERROR", message: error });
    }

    const page = parseStrictInt(req.query.page, 1);
    const limit = parseStrictInt(req.query.limit, 20);

    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      return res.status(400).json({
        code: "VALIDATION_ERROR", message: "Page must be positive and limit must be between 1 and 100.",
      });
    }

    const [transactions, total] = await Promise.all([
      FinancialTransaction.find(filter)
        .populate("payer", "name email")
        .populate("payee", "name email")
        .populate("property", "title")
        .populate("recordedBy", "name email")
        .populate("verifiedBy", "name email")
        .sort({ paymentDate: -1, createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),

      FinancialTransaction.countDocuments(filter),
    ]);

    return res.json({
      transactions,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    return next(error);
  }
});

// Verify a pending transaction.
// Refund verification uses a MongoDB transaction and an atomic write
// on the original revenue transaction to prevent concurrent over-refunding.

router.patch("/transactions/:id/verify", async (req, res, next) => {
  const { id } = req.params;

  if (!isValidObjectId(id)) {
    return res.status(400).json({
      code: "INVALID_TRANSACTION_ID", message: "Invalid transaction identifier.",
    });
  }

  let session;

  try {
    const pendingTransaction = await FinancialTransaction.findOne({
      _id: id,
      status: "pending",
    }).select("type");

    if (!pendingTransaction) {
      return res.status(404).json({
        code: "NOT_FOUND", message: "Pending transaction not found.",
      });
    }

    // Ordinary transactions do not require refund accounting.
    if (pendingTransaction.type !== "refund") {
      const transaction = await FinancialTransaction.findOneAndUpdate(
        {
          _id: id,
          status: "pending",
        },
        {
          $set: {
            status: "verified",
            verifiedBy: req.user._id,
            verifiedAt: new Date(),
            rejectionReason: "",
          },
        },
        {
          returnDocument: "after",
          runValidators: true,
        },
      );

      if (!transaction) {
        return res.status(404).json({
          code: "NOT_FOUND", message: "Pending transaction not found.",
        });
      }

      return res.json({
        message: "Transaction verified successfully.",
        transaction,
      });
    }

    session = await mongoose.startSession();

    let verifiedTransaction = null;

    await session.withTransaction(async () => {
      // Reset this variable whenever MongoDB retries the callback.
      verifiedTransaction = null;

      const refund = await FinancialTransaction.findOne({
        _id: id,
        type: "refund",
        status: "pending",
      }).session(session);

      if (!refund) {
        throw createRouteError("Pending refund not found.", 404);
      }

      if (!refund.originalTransaction) {
        throw createRouteError("This refund has no original transaction.", 400);
      }

      // Read the original transaction inside the same session.
      const original = await FinancialTransaction.findOne({
        _id: refund.originalTransaction,
        status: "verified",
      }).session(session);

      if (!original) {
        throw createRouteError(
          "The original transaction was not found or is not verified.",
          400,
        );
      }

      // Validate the original transaction type in JavaScript.
      if (!PLATFORM_REVENUE_TYPES.includes(original.type)) {
        throw createRouteError(
          "Refunds can only reference verified platform revenue transactions.",
          400,
        );
      }

      // Atomic write serializes concurrent refunds referencing
      // the same original transaction.
      const lockedOriginal = await FinancialTransaction.findOneAndUpdate(
        {
          _id: original._id,
          status: "verified",
        },
        {
          $inc: {
            refundVerificationVersion: 1,
          },
        },
        {
          session,
          returnDocument: "after",
          runValidators: true,
        },
      );

      if (!lockedOriginal) {
        throw createRouteError(
          "The original transaction could not be locked for refund verification.",
          409,
        );
      }

      const previousRefunds = await FinancialTransaction.aggregate([
        {
          $match: {
            originalTransaction: original._id,
            type: "refund",
            status: "verified",
            _id: { $ne: refund._id },
          },
        },
        {
          $group: {
            _id: null,
            total: { $sum: "$amount" },
          },
        },
      ]).session(session);

      const refundedAmount = previousRefunds[0]?.total || 0;

      if (refundedAmount + refund.amount > lockedOriginal.amount + 0.000001) {
        throw createRouteError(
          "Verified refunds cannot exceed the original amount.",
          400,
        );
      }

      verifiedTransaction = await FinancialTransaction.findOneAndUpdate(
        {
          _id: refund._id,
          status: "pending",
        },
        {
          $set: {
            status: "verified",
            verifiedBy: req.user._id,
            verifiedAt: new Date(),
            rejectionReason: "",
          },
        },
        {
          session,
          returnDocument: "after",
          runValidators: true,
        },
      );

      if (!verifiedTransaction) {
        throw createRouteError("Pending refund not found.", 404);
      }
    });

    if (!verifiedTransaction) {
      return res.status(409).json({
        code: "CONFLICT", message: "Refund verification could not be completed.",
      });
    }

    return res.json({
      message: "Refund verified successfully.",
      transaction: verifiedTransaction,
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        message: error.message,
      });
    }

    return next(error);
  } finally {
    if (session) {
      await session.endSession();
    }
  }
});

// Reject a pending transaction.
router.patch("/transactions/:id/reject", async (req, res, next) => {
  try {
    const { id } = req.params;
    const reason = req.body.reason;

    if (!isValidObjectId(id)) {
      return res.status(400).json({
        code: "INVALID_TRANSACTION_ID", message: "Invalid transaction identifier.",
      });
    }

    if (
      typeof reason !== "string" ||
      reason.trim().length < 3 ||
      reason.trim().length > 1000
    ) {
      return res.status(400).json({
        code: "VALIDATION_ERROR", message:
          "A rejection reason between 3 and 1000 characters is required.",
      });
    }

    const transaction = await FinancialTransaction.findOneAndUpdate(
      {
        _id: id,
        status: "pending",
      },
      {
        $set: {
          status: "rejected",
          rejectionReason: reason.trim(),
          verifiedBy: null,
          verifiedAt: null,
        },
      },
      {
        returnDocument: "after",
        runValidators: true,
      },
    );

    if (!transaction) {
      return res.status(404).json({
        code: "NOT_FOUND", message: "Pending transaction not found.",
      });
    }

    return res.json({
      message: "Transaction rejected successfully.",
      transaction,
    });
  } catch (error) {
    return next(error);
  }
});

// Financial dashboard summary.
router.get("/summary", async (req, res, next) => {
  try {
    const dateResult = getDateFilter(req.query);

    if (dateResult.error) {
      return res.status(400).json({
        code: "VALIDATION_ERROR", message: dateResult.error,
      });
    }

    const transactionDateMatch = {
      status: "verified",
      ...dateResult.filter,
    };

    const pendingDateMatch = {
      status: "pending",
      ...dateResult.filter,
    };

    if (pendingDateMatch.paymentDate) {
      pendingDateMatch.paymentDate = mongoose.trusted(
        pendingDateMatch.paymentDate,
      );
    }

    const [
      revenueTotals,
      transactionTotals,
      pendingCount,
      propertyOverview,
      monthlyRevenue,
      revenueBreakdown,
    ] = await Promise.all([
      FinancialTransaction.aggregate([
        { $match: transactionDateMatch },
        {
          $group: {
            _id: "$type",
            total: { $sum: "$amount" },
            count: { $sum: 1 },
          },
        },
      ]),

      FinancialTransaction.aggregate([
        { $match: transactionDateMatch },
        {
          $group: {
            _id: null,
            verifiedTransactionCount: { $sum: 1 },
            buyerPayments: {
              $sum: {
                $cond: [{ $eq: ["$type", "buyer_payment"] }, "$amount", 0],
              },
            },
            sellerPayouts: {
              $sum: {
                $cond: [{ $eq: ["$type", "seller_payout"] }, "$amount", 0],
              },
            },
            refunds: {
              $sum: {
                $cond: [{ $eq: ["$type", "refund"] }, "$amount", 0],
              },
            },
          },
        },
      ]),

      FinancialTransaction.countDocuments(pendingDateMatch),

      Property.aggregate([
        {
          $match: {
            status: "approved",
          },
        },
        {
          $group: {
            _id: "$availability",
            count: { $sum: 1 },
            askingValue: { $sum: "$price" },
            averageAskingPrice: { $avg: "$price" },
          },
        },
      ]),

      FinancialTransaction.aggregate([
        {
          $match: {
            ...transactionDateMatch,
            type: { $in: PLATFORM_REVENUE_TYPES },
          },
        },
        {
          $group: {
            _id: {
              year: { $year: "$paymentDate" },
              month: { $month: "$paymentDate" },
            },
            grossRevenue: { $sum: "$amount" },
            transactionCount: { $sum: 1 },
          },
        },
        { $sort: { "_id.year": 1, "_id.month": 1 } },
      ]),

      FinancialTransaction.aggregate([
        {
          $match: {
            ...transactionDateMatch,
            type: { $in: PLATFORM_REVENUE_TYPES },
          },
        },
        {
          $group: {
            _id: "$type",
            total: { $sum: "$amount" },
            count: { $sum: 1 },
          },
        },
      ]),
    ]);

    const totalsByType = Object.fromEntries(
      revenueTotals.map((item) => [item._id, item]),
    );

    const commission = totalsByType.platform_commission?.total || 0;
    const subscriptions = totalsByType.subscription?.total || 0;
    const serviceFees = totalsByType.service_fee?.total || 0;

    const grossPlatformRevenue = commission + subscriptions + serviceFees;

    const verifiedRefunds = totalsByType.refund?.total || 0;

    const transactionStats = transactionTotals[0] || {};

    const properties = {
      available: { count: 0, askingValue: 0, averageAskingPrice: 0 },
      rented: { count: 0, askingValue: 0, averageAskingPrice: 0 },
      sold: { count: 0, askingValue: 0, averageAskingPrice: 0 },
    };

    for (const item of propertyOverview) {
      properties[item._id] = {
        count: item.count,
        askingValue: item.askingValue,
        averageAskingPrice: item.averageAskingPrice || 0,
      };
    }

    return res.json({
      currency: "USD",
      revenue: {
        commission,
        subscriptions,
        serviceFees,
        grossPlatformRevenue,
        verifiedRefunds,
        netPlatformRevenue: grossPlatformRevenue - verifiedRefunds,
      },
      payments: {
        buyerPayments: transactionStats.buyerPayments || 0,
        sellerPayouts: transactionStats.sellerPayouts || 0,
      },
      transactions: {
        verified: transactionStats.verifiedTransactionCount || 0,
        pending: pendingCount,
      },
      properties: {
        totalCount: Object.values(properties).reduce(
          (sum, item) => sum + item.count,
          0,
        ),
        totalAskingValue: Object.values(properties).reduce(
          (sum, item) => sum + item.askingValue,
          0,
        ),
        available: properties.available,
        rented: properties.rented,
        sold: properties.sold,
        note: "Property asking values are listing prices, not confirmed payments or realized revenue.",
      },
      monthlyRevenue,
      revenueBreakdown,
    });
  } catch (error) {
    return next(error);
  }
});

// Export all matching transactions as CSV.
router.get("/export", async (req, res, next) => {
  try {
    const { filter, error } = buildTransactionFilter(req.query);

    if (error) {
      return res.status(400).json({ code: "VALIDATION_ERROR", message: error });
    }

    const total = await FinancialTransaction.countDocuments(filter);
    if (total > 10000) {
      return res.status(400).json({
        code: "EXPORT_LIMIT_EXCEEDED",
        message: "This export matches more than 10,000 transactions. Narrow the filters or date range and try again.",
      });
    }

    const transactions = await FinancialTransaction.find(filter)
      .populate("payer", "name")
      .populate("payee", "name")
      .populate("recordedBy", "name")
      .populate("verifiedBy", "name")
      .sort({ paymentDate: -1 })
      .limit(10000)
      .lean();

    const escapeCsv = (value) => {
      let safeValue = String(value ?? "");

      // Neutralize spreadsheet formula injection (CWE-1236), including raw
      // untrimmed values with leading control characters or whitespace.
      if (/^(?:[\u0000-\u001f]|[\s\u0000-\u001f]*[=+\-@])/.test(safeValue)) {
        safeValue = `'${safeValue}`;
      }

      return `"${safeValue.replace(/"/g, '""')}"`;
    };

    const headers = [
      "Date",
      "Type",
      "Amount",
      "Currency",
      "Status",
      "Payer",
      "Payee",
      "Reference",
      "Description",
      "Recorded By",
      "Verified By",
    ];

    const rows = transactions.map((item) => [
      item.paymentDate?.toISOString() || "",
      item.type,
      item.amount,
      item.currency,
      item.status,
      item.payer?.name || "",
      item.payee?.name || "",
      item.reference,
      item.description,
      item.recordedBy?.name || "",
      item.verifiedBy?.name || "",
    ]);

    const csv = [
      headers.map(escapeCsv).join(","),
      ...rows.map((row) => row.map(escapeCsv).join(",")),
    ].join("\n");

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="hantiraad-financial-transactions.csv"',
    );

    return res.send(`\uFEFF${csv}`);
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
