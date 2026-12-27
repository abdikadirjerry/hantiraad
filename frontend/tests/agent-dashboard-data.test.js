import { test } from "node:test";
import assert from "node:assert/strict";

import {
  getAgentDashboardMetricCards,
  getCurrentAgentDashboardMetrics,
  normalizeAgentDashboardMetrics,
  parseAgentDashboardData,
  formatUsdCents,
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

test("normalizes exact revenue cents by plan and fails closed for malformed values", () => {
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
    metrics: { totalProperties: 7, grossPaymentsCents: "900719925474099312", adjustmentsCents: "-2", refundsCents: "10", netRevenueCents: "900719925474099300", totalSaleProperties: 3, totalRentProperties: 4 },
  });
  assert.deepEqual(pro, { accountId: "pro-1", planCode: "pro", totalProperties: 7, grossPaymentsCents: "900719925474099312", adjustmentsCents: "-2", refundsCents: "10", netRevenueCents: "900719925474099300" });

  const agency = normalizeAgentDashboardMetrics({
    accountId: "agency-1",
    planCode: "agency",
    metrics: { totalProperties: 9, totalSaleProperties: 5, totalRentProperties: 4, financialMetricsUnavailable: true },
  });
  assert.deepEqual(agency, {
    accountId: "agency-1", planCode: "agency", totalProperties: 9,
    totalSaleProperties: 5, totalRentProperties: 4, financialMetricsUnavailable: true,
  });
  assert.equal(normalizeAgentDashboardMetrics({ accountId: "x", planCode: "unknown", metrics: { totalProperties: 1 } }), null);
  assert.equal(normalizeAgentDashboardMetrics({ accountId: "x", planCode: "pro", metrics: { totalProperties: 1, grossPaymentsCents: 1 } }).financialMetricsUnavailable, true);
});

test("metric cards show exact finance fields to entitled Owners/Admins, and no finance to Members", () => {
  const free = normalizeAgentDashboardMetrics({ accountId: "free-1", planCode: "free", metrics: { totalProperties: 4, totalSaleProperties: 2, totalRentProperties: 2 } });
  const pro = normalizeAgentDashboardMetrics({ accountId: "pro-1", planCode: "pro", metrics: { totalProperties: 7, grossPaymentsCents: "100", adjustmentsCents: "0", refundsCents: "0", netRevenueCents: "100" } });
  const agency = normalizeAgentDashboardMetrics({ accountId: "agency-1", planCode: "agency", metrics: { totalProperties: 9, totalSaleProperties: 5, totalRentProperties: 4, grossPaymentsCents: "100", adjustmentsCents: "0", refundsCents: "0", netRevenueCents: "100", saleRevenue: { grossPaymentsCents: "60", adjustmentsCents: "0", refundsCents: "0", netRevenueCents: "60" }, rentRevenue: { grossPaymentsCents: "40", adjustmentsCents: "0", refundsCents: "0", netRevenueCents: "40" } } });
  assert.deepEqual(getAgentDashboardMetricCards(free).map(({ labelKey }) => labelKey), ["totalProperties", "totalSaleProperties", "totalRentProperties"]);
  assert.deepEqual(getAgentDashboardMetricCards(pro).map(({ labelKey }) => labelKey), ["totalProperties", "grossPayments", "adjustments", "refunds", "netRevenue"]);
  assert.deepEqual(getAgentDashboardMetricCards(agency).map(({ labelKey }) => labelKey), ["totalProperties", "totalSaleProperties", "totalRentProperties", "grossPayments", "adjustments", "refunds", "netRevenue", "saleGrossPayments", "saleAdjustments", "saleRefunds", "saleNetRevenue", "rentGrossPayments", "rentAdjustments", "rentRefunds", "rentNetRevenue"]);
  assert.deepEqual(getAgentDashboardMetricCards(agency, "member").map(({ labelKey }) => labelKey), ["totalProperties", "totalSaleProperties", "totalRentProperties"]);
});

test("formats large integer-cent strings without floating-point conversion", () => {
  assert.match(formatUsdCents("900719925474099312", "en"), /9,007,199,254,740,993\.12/);
  assert.match(formatUsdCents("-5", "en"), /-\$0\.05/);
  assert.equal(formatUsdCents("unsafe.1", "en"), "—");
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
