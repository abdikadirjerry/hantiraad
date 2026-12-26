const isCount = (value) => Number.isInteger(value) && value >= 0;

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
    if (raw.revenueAvailable !== false) return null;
    normalized.revenueAvailable = false;
  }
  return normalized;
}

export function getAgentDashboardMetricCards(metrics) {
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
  if (metrics.planCode === "pro") {
    cards.push({ labelKey: "totalRevenue", revenueUnavailable: true });
  }
  if (metrics.planCode === "agency") {
    cards.push(
      { labelKey: "totalRevenue", revenueUnavailable: true },
      { labelKey: "totalSaleRevenue", revenueUnavailable: true },
      { labelKey: "totalRentRevenue", revenueUnavailable: true },
    );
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
