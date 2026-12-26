const { test } = require("node:test");
const assert = require("node:assert/strict");
const { getPlan, listPlans } = require("../config/subscriptionPlans");
const {
  addAnchoredBillingMonths,
  getGraceEnd,
  proratedUpgradeCents,
  proratedUpgradeCentsFromMilliseconds,
  moneyFromCents,
  resolveEffectivePlan,
} = require("../utils/subscriptionBilling");

test("catalog exposes the approved versioned plan prices and limits", () => {
  assert.deepEqual(listPlans().map(({ code, monthlyPriceCents, activeListings, imagesPerProperty, videoEnabled, featuredCredits, accounts }) => ({ code, monthlyPriceCents, activeListings, imagesPerProperty, videoEnabled, featuredCredits, accounts })), [
    { code: "free", monthlyPriceCents: 0, activeListings: 3, imagesPerProperty: 5, videoEnabled: false, featuredCredits: 0, accounts: 1 },
    { code: "pro", monthlyPriceCents: 1000, activeListings: 20, imagesPerProperty: 10, videoEnabled: true, featuredCredits: 2, accounts: 1 },
    { code: "agency", monthlyPriceCents: 2500, activeListings: 100, imagesPerProperty: 10, videoEnabled: true, featuredCredits: 5, accounts: 5 },
  ]);
  assert.equal(getPlan("agency").version, 1);
  assert.equal(getPlan("unknown"), null);
});

test("fixed UTC billing anchor handles month ends and leap years without drift", () => {
  const jan31 = new Date("2024-01-31T14:25:30.125Z");
  const feb = addAnchoredBillingMonths(jan31, 31);
  assert.equal(feb.toISOString(), "2024-02-29T14:25:30.125Z");
  assert.equal(addAnchoredBillingMonths(feb, 31).toISOString(), "2024-03-31T14:25:30.125Z");
  assert.equal(addAnchoredBillingMonths(new Date("2025-01-31T00:00:00Z"), 31).toISOString(), "2025-02-28T00:00:00.000Z");
});

test("grace is exactly 72 hours and the boundary becomes Free", () => {
  const end = new Date("2026-04-01T00:00:00.000Z");
  const graceEnd = getGraceEnd(end);
  assert.equal(graceEnd.toISOString(), "2026-04-04T00:00:00.000Z");
  const subscription = { planCode: "pro", periodStartAt: new Date("2026-03-01T00:00:00Z"), periodEndAt: end, graceEndsAt: graceEnd };
  assert.equal(resolveEffectivePlan(subscription, end).reason, "grace");
  assert.equal(resolveEffectivePlan(subscription, new Date(graceEnd.getTime() - 1)).planCode, "pro");
  assert.equal(resolveEffectivePlan(subscription, graceEnd).planCode, "free");
});

test("proration uses integer decimal arithmetic and ROUND_HALF_UP at half-cent boundaries", () => {
  assert.equal(proratedUpgradeCents(2500, 1000, 15, 30), 750);
  assert.equal(proratedUpgradeCents(1001, 1000, 1, 2), 1);
  assert.equal(proratedUpgradeCents(1001, 1000, 1, 3), 0);
  assert.equal(proratedUpgradeCents(1001, 1000, 3, 6), 1);
  assert.equal(proratedUpgradeCentsFromMilliseconds(1001, 1000, 500, 1000), 1);
  assert.equal(proratedUpgradeCentsFromMilliseconds(1001, 1000, 499, 1000), 0);
  assert.equal(moneyFromCents(750), "7.50");
});

test("effective plan respects a paid scheduled downgrade and cancellation period", () => {
  const end = new Date("2026-05-01T00:00:00Z");
  const subscription = {
    planCode: "agency",
    periodStartAt: new Date("2026-04-01T00:00:00Z"),
    periodEndAt: end,
    scheduledPlanCode: "pro",
    scheduledPeriodStartAt: end,
    scheduledPeriodEndAt: new Date("2026-06-01T00:00:00Z"),
  };
  assert.equal(resolveEffectivePlan(subscription, new Date(end.getTime() - 1)).planCode, "agency");
  assert.equal(resolveEffectivePlan(subscription, end).planCode, "pro");
  assert.equal(resolveEffectivePlan({ ...subscription, scheduledPlanCode: undefined, cancelAtPeriodEnd: true }, end).planCode, "agency");
});
