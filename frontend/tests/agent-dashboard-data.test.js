import { test } from "node:test";
import assert from "node:assert/strict";

import {
  getAgentDashboardMetricCards,
  getCurrentAgentDashboardMetrics,
  normalizeAgentDashboardMetrics,
  parseAgentDashboardData,
} from "../src/utils/agentDashboardData.js";

const pagination = { page: 1, limit: 20, total: 1, totalPages: 1 };

test("parses inquiries from the paginated agent response", () => {
  const properties = [{ _id: "property-1" }];
  const inquiries = [{ _id: "inquiry-1", status: "pending" }];

  assert.deepEqual(
    parseAgentDashboardData(properties, {
      inquiries,
      pagination,
      summary: { pending: 1 },
    }),
    { properties, inquiries, metrics: null },
  );
});

test("accepts an empty paginated inquiry response", () => {
  const properties = [];

  assert.deepEqual(
    parseAgentDashboardData(properties, {
      inquiries: [],
      pagination: { ...pagination, total: 0, totalPages: 0 },
      summary: {},
    }),
    { properties, inquiries: [], metrics: null },
  );
});

test("normalizes plan metrics without retaining unauthorized breakdown or money fields", () => {
  const free = normalizeAgentDashboardMetrics({
    accountId: "free-1",
    planCode: "free",
    metrics: { totalProperties: 4, totalSaleProperties: 2, totalRentProperties: 2, totalRevenue: 999 },
  });
  assert.deepEqual(free, {
    accountId: "free-1", planCode: "free", totalProperties: 4,
    totalSaleProperties: 2, totalRentProperties: 2,
  });

  const pro = normalizeAgentDashboardMetrics({
    accountId: "pro-1",
    planCode: "pro",
    metrics: { totalProperties: 7, revenueAvailable: false, totalSaleProperties: 3, totalRentProperties: 4, totalRevenue: 100 },
  });
  assert.deepEqual(pro, { accountId: "pro-1", planCode: "pro", totalProperties: 7, revenueAvailable: false });

  const agency = normalizeAgentDashboardMetrics({
    accountId: "agency-1",
    planCode: "agency",
    metrics: { totalProperties: 9, totalSaleProperties: 5, totalRentProperties: 4, revenueAvailable: false },
  });
  assert.deepEqual(agency, {
    accountId: "agency-1", planCode: "agency", totalProperties: 9,
    totalSaleProperties: 5, totalRentProperties: 4, revenueAvailable: false,
  });
  assert.equal(normalizeAgentDashboardMetrics({ accountId: "x", planCode: "unknown", metrics: { totalProperties: 1 } }), null);
  assert.equal(normalizeAgentDashboardMetrics({ accountId: "x", planCode: "pro", metrics: { totalProperties: 1, revenueAvailable: true } }), null);
});

test("metric card projection obeys Free, Pro, and Agency visibility", () => {
  const free = normalizeAgentDashboardMetrics({ accountId: "free-1", planCode: "free", metrics: { totalProperties: 4, totalSaleProperties: 2, totalRentProperties: 2 } });
  const pro = normalizeAgentDashboardMetrics({ accountId: "pro-1", planCode: "pro", metrics: { totalProperties: 7, revenueAvailable: false } });
  const agency = normalizeAgentDashboardMetrics({ accountId: "agency-1", planCode: "agency", metrics: { totalProperties: 9, totalSaleProperties: 5, totalRentProperties: 4, revenueAvailable: false } });
  assert.deepEqual(getAgentDashboardMetricCards(free).map(({ labelKey }) => labelKey), ["totalProperties", "totalSaleProperties", "totalRentProperties"]);
  assert.deepEqual(getAgentDashboardMetricCards(pro).map(({ labelKey }) => labelKey), ["totalProperties", "totalRevenue"]);
  assert.deepEqual(getAgentDashboardMetricCards(agency).map(({ labelKey }) => labelKey), ["totalProperties", "totalSaleProperties", "totalRentProperties", "totalRevenue", "totalSaleRevenue", "totalRentRevenue"]);
});

test("metrics from a previous account or context revision are not visible", () => {
  const state = {
    accountId: "agency-1",
    revision: 8,
    metrics: { accountId: "agency-1", planCode: "agency", totalProperties: 4 },
  };
  assert.equal(getCurrentAgentDashboardMetrics(state, "personal-1", 9), null);
  assert.equal(getCurrentAgentDashboardMetrics(state, "agency-1", 9), null);
  assert.equal(getCurrentAgentDashboardMetrics(state, "agency-1", 8), state.metrics);
  assert.equal(getCurrentAgentDashboardMetrics({ ...state, metrics: { ...state.metrics, accountId: "other" } }, "agency-1", 8), null);
});

test("rejects malformed property or inquiry response data", () => {
  assert.equal(parseAgentDashboardData([], null), null);
  assert.equal(parseAgentDashboardData([], { inquiries: {} }), null);
  assert.equal(parseAgentDashboardData({}, { inquiries: [] }), null);
});
