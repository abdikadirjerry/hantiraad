const isCount = (value) => Number.isInteger(value) && value >= 0;
const isCents = (value) => typeof value === "string" && /^(?:0|[1-9]\d*|-[1-9]\d*)$/.test(value);

export function normalizeAgentDashboardMetrics(response) {
  const raw = response?.metrics;
  if (
    typeof response?.accountId !== "string" ||
    !response.accountId ||
    !["free", "pro", "agency"].includes(response.planCode) ||
    !raw ||
    !isCount(raw.totalProperties)
  ) {
    return null;
  }

  const normalized = {
    accountId: response.accountId,
    planCode: response.planCode,
    totalProperties: raw.totalProperties,
  };
  if (response.planCode === "free" || response.planCode === "agency") {
    if (!isCount(raw.totalSaleProperties) || !isCount(raw.totalRentProperties)) return null;
    normalized.totalSaleProperties = raw.totalSaleProperties;
    normalized.totalRentProperties = raw.totalRentProperties;
  }
  if (response.planCode !== "free") {
    if (raw.financialMetricsUnavailable === true) {
      normalized.financialMetricsUnavailable = true;
    } else if ([raw.grossPaymentsCents, raw.adjustmentsCents, raw.refundsCents, raw.netRevenueCents].every(isCents)) {
      normalized.grossPaymentsCents = raw.grossPaymentsCents;
      normalized.adjustmentsCents = raw.adjustmentsCents;
      normalized.refundsCents = raw.refundsCents;
      normalized.netRevenueCents = raw.netRevenueCents;
      if (response.planCode === "agency") {
        const validBreakdown = (item) => item && [item.grossPaymentsCents, item.adjustmentsCents, item.refundsCents, item.netRevenueCents].every(isCents);
        if (!validBreakdown(raw.saleRevenue) || !validBreakdown(raw.rentRevenue)) return null;
        normalized.saleRevenue = raw.saleRevenue;
        normalized.rentRevenue = raw.rentRevenue;
      }
    } else {
      normalized.financialMetricsUnavailable = true;
    }
  }
  return normalized;
}

export function formatUsdCents(value, language = "en") {
  if (!isCents(value)) return "—";
  const cents = BigInt(value);
  const negative = cents < 0n;
  const absolute = negative ? -cents : cents;
  const dollars = absolute / 100n;
  const fraction = String(absolute % 100n).padStart(2, "0");
  const locale = language === "en" ? "en-US" : "so-SO";
  const formatter = new Intl.NumberFormat(locale, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const whole = formatter.format(dollars);
  const minus = negative ? (formatter.formatToParts(-1n).find((part) => part.type === "minusSign")?.value || "-") : "";
  const decimal = new Intl.NumberFormat(locale).formatToParts(1.1).find((part) => part.type === "decimal")?.value || ".";
  return `${minus}${whole}${decimal}${fraction}`;
}

export function getAgentDashboardMetricCards(metrics, role = "owner") {
  if (!metrics) return [];
  const cards = [
    { labelKey: "totalProperties", value: metrics.totalProperties },
  ];
  if (metrics.planCode === "free" || metrics.planCode === "agency") {
    cards.push(
      { labelKey: "totalSaleProperties", value: metrics.totalSaleProperties },
      { labelKey: "totalRentProperties", value: metrics.totalRentProperties },
    );
  }
  const financialRole = role === "owner" || role === "admin";
  if (metrics.planCode !== "free" && financialRole) {
    if (metrics.financialMetricsUnavailable) {
      cards.push({ labelKey: "netRevenue", revenueUnavailable: true });
    } else {
      cards.push(
        { labelKey: "grossPayments", cents: metrics.grossPaymentsCents },
        { labelKey: "adjustments", cents: metrics.adjustmentsCents },
        { labelKey: "refunds", cents: metrics.refundsCents },
        { labelKey: "netRevenue", cents: metrics.netRevenueCents },
      );
    }
  }
  if (metrics.planCode === "agency" && financialRole && metrics.saleRevenue && metrics.rentRevenue) {
    for (const [label, revenue] of [["sale", metrics.saleRevenue], ["rent", metrics.rentRevenue]]) {
      cards.push(
        { labelKey: `${label}GrossPayments`, cents: revenue.grossPaymentsCents },
        { labelKey: `${label}Adjustments`, cents: revenue.adjustmentsCents },
        { labelKey: `${label}Refunds`, cents: revenue.refundsCents },
        { labelKey: `${label}NetRevenue`, cents: revenue.netRevenueCents },
      );
    }
  }
  return cards;
}

export function getCurrentAgentDashboardMetrics(state, accountId, revision) {
  if (
    state?.accountId !== accountId ||
    state?.revision !== revision ||
    !state.metrics ||
    state.metrics.accountId !== accountId
  ) {
    return null;
  }
  return state.metrics;
}

export function parseAgentDashboardData(properties, inquiryResponse, metricsResponse = null) {
  if (!Array.isArray(properties) || !Array.isArray(inquiryResponse?.inquiries)) {
    return null;
  }

  return {
    properties,
    inquiries: inquiryResponse.inquiries,
    metrics: normalizeAgentDashboardMetrics(metricsResponse),
  };
}
