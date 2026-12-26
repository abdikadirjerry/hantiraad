const AgentSubscription = require("../models/AgentSubscription");
const mongoose = require("mongoose");
const SubscriptionPayment = require("../models/SubscriptionPayment");
const { grantPeriodCredits } = require("./subscriptionService");
const entitlementService = require("./entitlementService");

async function reconcileExpiredSubscriptions(now = new Date()) {
  const due = await AgentSubscription.find({
    planCode: mongoose.trusted({ $in: ["pro", "agency"] }),
    periodEndAt: mongoose.trusted({ $lte: now }),
  })
    .select("_id accountId planCode periodStartAt periodEndAt graceEndsAt billingAnchorDay cancelAtPeriodEnd scheduledPlanCode scheduledPeriodStartAt scheduledPeriodEndAt scheduledPaymentId version")
    .lean();
  const results = { activated: 0, expired: 0, skipped: 0 };
  for (const subscription of due) {
    if (
      !subscription.cancelAtPeriodEnd &&
      subscription.scheduledPlanCode &&
      subscription.scheduledPlanCode !== "free" &&
      subscription.scheduledPaymentId &&
      subscription.scheduledPeriodStartAt &&
      subscription.scheduledPeriodStartAt <= now
    ) {
      const session = await mongoose.startSession();
      let activated = false;
      try {
        await session.withTransaction(async () => {
          activated = false;
          const payment = await SubscriptionPayment.findOne({
            _id: subscription.scheduledPaymentId,
            accountId: subscription.accountId,
            action: "scheduled_downgrade",
            outcome: "success",
            targetPlanCode: subscription.scheduledPlanCode,
            periodStartAt: subscription.scheduledPeriodStartAt,
            periodEndAt: subscription.scheduledPeriodEndAt,
          }).session(session);
          if (!payment) return;
          const update = await AgentSubscription.findOneAndUpdate(
            { _id: subscription._id, version: subscription.version, periodEndAt: subscription.periodEndAt, scheduledPaymentId: subscription.scheduledPaymentId, cancelAtPeriodEnd: mongoose.trusted({ $ne: true }) },
            { $set: {
              planCode: subscription.scheduledPlanCode,
              planVersion: payment.targetPlanVersion,
              periodStartAt: subscription.scheduledPeriodStartAt,
              periodEndAt: subscription.scheduledPeriodEndAt,
              graceEndsAt: new Date(subscription.scheduledPeriodEndAt.getTime() + 72 * 60 * 60 * 1000),
              status: "active",
              scheduledPlanCode: null,
              scheduledPeriodStartAt: null,
              scheduledPeriodEndAt: null,
              scheduledPaymentId: null,
            }, $inc: { version: 1 } },
            { returnDocument: "after", session },
          );
          if (!update) return;
          await grantPeriodCredits({
            accountId: update.accountId,
            payment,
            planCode: update.planCode,
            periodStartAt: update.periodStartAt,
            periodEndAt: update.periodEndAt,
            session,
          });
          await entitlementService.reconcileAccountVisibility(update.accountId, { session, now });
          activated = true;
        });
      } finally { await session.endSession(); }
      if (activated) results.activated += 1;
      else results.skipped += 1;
      continue;
    }
    const graceEndsAt = subscription.graceEndsAt || new Date(subscription.periodEndAt.getTime() + 72 * 60 * 60 * 1000);
    if (now < graceEndsAt) { results.skipped += 1; continue; }
    const session = await mongoose.startSession();
    let expired = false;
    try {
      await session.withTransaction(async () => {
        expired = false;
        const update = await AgentSubscription.updateOne(
          { _id: subscription._id, version: subscription.version, periodEndAt: subscription.periodEndAt, graceEndsAt: subscription.graceEndsAt || null },
          { $set: { planCode: "free", planVersion: 1, status: "expired", cancelAtPeriodEnd: false, scheduledPlanCode: null, scheduledPeriodStartAt: null, scheduledPeriodEndAt: null, scheduledPaymentId: null }, $inc: { version: 1 } },
          { session },
        );
        if (update.modifiedCount !== 1) return;
        await entitlementService.reconcileAccountVisibility(subscription.accountId, { session, now });
        expired = true;
      });
    } finally {
      await session.endSession();
    }
    if (expired) {
      results.expired += 1;
    } else {
      results.skipped += 1;
    }
  }
  return results;
}

function startSubscriptionExpiryWorker({ intervalMs = 60_000, logger = console } = {}) {
  const timer = setInterval(() => {
    reconcileExpiredSubscriptions().catch((error) => logger.error("Subscription expiry reconciliation failed:", error));
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

module.exports = { reconcileExpiredSubscriptions, startSubscriptionExpiryWorker };
