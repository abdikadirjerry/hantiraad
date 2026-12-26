const { test } = require("node:test");
const assert = require("node:assert/strict");
const { buildSubscriptionBackfillReport } = require("../services/subscriptionBackfill");

test("dry-run report plans personal Free accounts and old properties without modifying inputs", () => {
  const agent = { _id: "agent-1", role: "agent", isVerified: true };
  const properties = Array.from({ length: 5 }, (_, index) => ({ _id: `property-${index}`, agent: "agent-1", status: index === 4 ? "rejected" : "approved", availability: "available", createdAt: new Date(Date.UTC(2025, 0, index + 1)) }));
  const report = buildSubscriptionBackfillReport({ users: [agent], properties, now: new Date("2026-01-01T00:00:00Z") });
  assert.equal(report.safeToApply, true);
  assert.equal(report.counts.personalAccountsToCreate, 1);
  assert.equal(report.counts.verifiedAgentsPreserved, 1);
  assert.equal(report.propertiesToLink.length, 5);
  assert.deepEqual(Object.values(report.freeVisibilityShadow)[0], ["property-3"]);
  assert.equal(Object.hasOwn(properties[0], "accountId"), false);
});

test("dry-run detects duplicate personal accounts, multiple Agencies, and seat overflow", () => {
  const accounts = [
    { _id: "p1", type: "personal", ownerUserId: "u1" },
    { _id: "p2", type: "personal", ownerUserId: "u1" },
    { _id: "a1", type: "agency" },
    { _id: "a2", type: "agency" },
  ];
  const memberships = [
    { accountId: "a1", userId: "u1", status: "active", role: "owner" },
    { accountId: "a2", userId: "u1", status: "active", role: "owner" },
    ...Array.from({ length: 5 }, (_, i) => ({ accountId: "a1", userId: `u${i + 2}`, status: "active", role: "member" })),
  ];
  const report = buildSubscriptionBackfillReport({ users: [{ _id: "u1", role: "agent" }], accounts, memberships });
  assert.equal(report.safeToApply, false);
  assert.ok(report.conflicts.some((item) => item.type === "duplicate_personal_accounts"));
  assert.ok(report.conflicts.some((item) => item.type === "multiple_active_agencies"));
  assert.ok(report.conflicts.some((item) => item.type === "agency_seat_overflow"));
});

test("legacy transaction types are counted but never mapped to a paid subscription", () => {
  const report = buildSubscriptionBackfillReport({ users: [{ _id: "u1", role: "agent" }], legacyTransactions: [{ type: "subscription", status: "verified" }] });
  assert.equal(report.counts.legacyTransactionsByStatus.legacySubscriptionType, 1);
  assert.equal(report.accountsToCreate[0].initialPlan, "free");
});
