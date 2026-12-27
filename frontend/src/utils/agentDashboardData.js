const isCount = (value) => Number.isInteger(value) && value >= 0;
const isCents = (value) => typeof value === "string" && /^(?:0|[1-9]\d*|-[1-9]\d*)$/.test(value);

export function normalizeAgentDashboardMetrics(response) {
  const raw = response?.metrics;
  if (
    typeof response?.accountId !== "string" ||
    !response.accountId ||
    !raw ||
    !isCount(raw.totalProperties)
  ) {
    return null;
  }

  const normalized = {
    accountId: response.accountId,
    totalProperties: raw.totalProperties,
  };
  if (!isCount(raw.totalSaleProperties) || !isCount(raw.totalRentProperties)) return null;
  normalized.totalSaleProperties = raw.totalSaleProperties;
  normalized.totalRentProperties = raw.totalRentProperties;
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

export function getAgentDashboardMetricCards(metrics) {
  if (!metrics) return [];
  return [
    { labelKey: "totalProperties", value: metrics.totalProperties },
    { labelKey: "totalSaleProperties", value: metrics.totalSaleProperties },
    { labelKey: "totalRentProperties", value: metrics.totalRentProperties },
  ];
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
