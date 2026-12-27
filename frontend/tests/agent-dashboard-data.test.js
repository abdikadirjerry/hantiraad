import { test } from "node:test";
import assert from "node:assert/strict";
import { getAgentDashboardMetricCards, getCurrentAgentDashboardMetrics, normalizeAgentDashboardMetrics, parseAgentDashboardData } from "../src/utils/agentDashboardData.js";

test("agent dashboard metrics contain marketplace property counts only", () => {
  const metrics = normalizeAgentDashboardMetrics({ accountId: "account-a", metrics: { totalProperties: 4, totalSaleProperties: 2, totalRentProperties: 2, netRevenueCents: "999" } });
  assert.deepEqual(metrics, { accountId: "account-a", totalProperties: 4, totalSaleProperties: 2, totalRentProperties: 2 });
  assert.deepEqual(getAgentDashboardMetricCards(metrics).map(({ labelKey }) => labelKey), ["totalProperties", "totalSaleProperties", "totalRentProperties"]);
  assert.equal(normalizeAgentDashboardMetrics({ accountId: "account-a", metrics: { totalProperties: -1 } }), null);
});

test("account scoped dashboard data clears after account or revision changes", () => {
  const state = { accountId: "a", revision: 2, metrics: { accountId: "a", totalProperties: 1 } };
  assert.equal(getCurrentAgentDashboardMetrics(state, "b", 3), null);
  assert.equal(getCurrentAgentDashboardMetrics(state, "a", 3), null);
  assert.equal(getCurrentAgentDashboardMetrics(state, "a", 2), state.metrics);
});

test("property and inquiry data parsing remains available", () => {
  const properties = [{ _id: "p1" }];
  const inquiries = [{ _id: "i1" }];
  assert.deepEqual(parseAgentDashboardData(properties, { inquiries }, { accountId: "a", metrics: { totalProperties: 1, totalSaleProperties: 1, totalRentProperties: 0 } }), {
    properties, inquiries, metrics: { accountId: "a", totalProperties: 1, totalSaleProperties: 1, totalRentProperties: 0 },
  });
  assert.equal(parseAgentDashboardData([], null), null);
});
