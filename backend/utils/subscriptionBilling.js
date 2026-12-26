const DAY_SECONDS = 24 * 60 * 60;
const GRACE_SECONDS = 3 * DAY_SECONDS;

const asDate = (value, name = "date") => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new TypeError(`${name} must be a valid date.`);
  return date;
};

const daysInUtcMonth = (year, monthIndex) => new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();

function addAnchoredBillingMonths(value, anchorDay, months = 1) {
  const date = asDate(value);
  if (!Number.isInteger(anchorDay) || anchorDay < 1 || anchorDay > 31) {
    throw new RangeError("billing anchor day must be an integer from 1 to 31.");
  }
  if (!Number.isInteger(months) || months < 0) throw new RangeError("months must be a non-negative integer.");
  const absoluteMonth = date.getUTCFullYear() * 12 + date.getUTCMonth() + months;
  const year = Math.floor(absoluteMonth / 12);
  const month = absoluteMonth % 12;
  const day = Math.min(anchorDay, daysInUtcMonth(year, month));
  return new Date(Date.UTC(
    year,
    month,
    day,
    date.getUTCHours(),
    date.getUTCMinutes(),
    date.getUTCSeconds(),
    date.getUTCMilliseconds(),
  ));
}

const getGraceEnd = (periodEndAt) => new Date(asDate(periodEndAt, "periodEndAt").getTime() + GRACE_SECONDS * 1000);

function getRemainingPeriodSeconds(nowValue, periodStartValue, periodEndValue) {
  const now = asDate(nowValue, "now").getTime();
  const start = asDate(periodStartValue, "periodStartAt").getTime();
  const end = asDate(periodEndValue, "periodEndAt").getTime();
  if (end <= start) throw new RangeError("periodEndAt must be after periodStartAt.");
  return Math.max(0, Math.min(end - now, end - start)) / 1000;
}

// Inputs and output are integer cents/seconds. BigInt avoids binary floating point.
function proratedUpgradeCents(targetPriceCents, currentPriceCents, remainingSeconds, totalPeriodSeconds) {
  for (const [name, value] of [["targetPriceCents", targetPriceCents], ["currentPriceCents", currentPriceCents]]) {
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} must be a non-negative integer.`);
  }
  if (targetPriceCents <= currentPriceCents) throw new RangeError("target plan must be more expensive for an upgrade.");
  if (!Number.isSafeInteger(remainingSeconds) || !Number.isSafeInteger(totalPeriodSeconds) || totalPeriodSeconds <= 0 || remainingSeconds < 0 || remainingSeconds > totalPeriodSeconds) {
    throw new RangeError("remaining seconds must be between zero and a positive period length.");
  }
  const numerator = BigInt(targetPriceCents - currentPriceCents) * BigInt(remainingSeconds);
  const denominator = BigInt(totalPeriodSeconds);
  // ROUND_HALF_UP to the nearest cent.
  return Number((numerator * 2n + denominator) / (2n * denominator));
}

function proratedUpgradeCentsFromMilliseconds(targetPriceCents, currentPriceCents, remainingMilliseconds, totalPeriodMilliseconds) {
  for (const [name, value] of [["targetPriceCents", targetPriceCents], ["currentPriceCents", currentPriceCents]]) {
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} must be a non-negative integer.`);
  }
  if (targetPriceCents <= currentPriceCents || !Number.isSafeInteger(remainingMilliseconds) || !Number.isSafeInteger(totalPeriodMilliseconds) || totalPeriodMilliseconds <= 0 || remainingMilliseconds < 0 || remainingMilliseconds > totalPeriodMilliseconds) {
    throw new RangeError("remaining milliseconds must be between zero and a positive period length for a paid-tier upgrade.");
  }
  const numerator = BigInt(targetPriceCents - currentPriceCents) * BigInt(remainingMilliseconds);
  const denominator = BigInt(totalPeriodMilliseconds);
  return Number((numerator * 2n + denominator) / (2n * denominator));
}

const moneyFromCents = (cents) => {
  if (!Number.isSafeInteger(cents) || cents < 0) throw new RangeError("amount cents must be a non-negative integer.");
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
};

function resolveEffectivePlan(subscription, nowValue = new Date()) {
  if (!subscription) return { planCode: "free", reason: "no_subscription", periodStartAt: null, periodEndAt: null };
  const now = asDate(nowValue, "now");
  const currentPlan = subscription.planCode || "free";
  const periodStartAt = subscription.periodStartAt ? asDate(subscription.periodStartAt) : null;
  const periodEndAt = subscription.periodEndAt ? asDate(subscription.periodEndAt) : null;

  if (subscription.cancelAtPeriodEnd && periodEndAt && now < periodEndAt) {
    return { planCode: currentPlan, reason: "paid_period", periodStartAt, periodEndAt };
  }

  if (
    !subscription.cancelAtPeriodEnd &&
    subscription.scheduledPlanCode &&
    subscription.scheduledPlanCode !== "free" &&
    subscription.scheduledPeriodStartAt &&
    now >= asDate(subscription.scheduledPeriodStartAt)
  ) {
    return {
      planCode: subscription.scheduledPlanCode,
      reason: "scheduled_paid_period",
      periodStartAt: asDate(subscription.scheduledPeriodStartAt),
      periodEndAt: subscription.scheduledPeriodEndAt ? asDate(subscription.scheduledPeriodEndAt) : null,
    };
  }

  if (currentPlan === "free" || !periodEndAt) return { planCode: "free", reason: "free", periodStartAt, periodEndAt };
  if (now < periodEndAt) return { planCode: currentPlan, reason: "paid_period", periodStartAt, periodEndAt };
  const graceEndsAt = subscription.graceEndsAt ? asDate(subscription.graceEndsAt) : getGraceEnd(periodEndAt);
  if (now < graceEndsAt) return { planCode: currentPlan, reason: "grace", periodStartAt, periodEndAt, graceEndsAt };
  return { planCode: "free", reason: "grace_expired", periodStartAt, periodEndAt, graceEndsAt };
}

module.exports = {
  DAY_SECONDS,
  GRACE_SECONDS,
  addAnchoredBillingMonths,
  getGraceEnd,
  getRemainingPeriodSeconds,
  proratedUpgradeCents,
  proratedUpgradeCentsFromMilliseconds,
  moneyFromCents,
  resolveEffectivePlan,
};
