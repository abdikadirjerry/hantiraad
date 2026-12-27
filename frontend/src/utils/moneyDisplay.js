import { formatUsdCents } from "./agentDashboardData.js";

/**
 * Formats integer-cent amounts (number or canonical integer-cent string) using
 * BigInt-safe USD formatting. Never divides through floating-point Number.
 */
export function formatSubscriptionAmountCents(amountCents, currency = "USD", language = "en") {
  if (currency !== "USD") return "—";
  if (typeof amountCents === "string") {
    return formatUsdCents(amountCents, language);
  }
  if (typeof amountCents === "bigint") {
    return formatUsdCents(amountCents.toString(10), language);
  }
  if (typeof amountCents === "number" && Number.isSafeInteger(amountCents)) {
    return formatUsdCents(BigInt(amountCents).toString(10), language);
  }
  return "—";
}

export function formatPaymentProviderLabel(provider) {
  if (provider === "zaad") return "ZAAD";
  if (provider === "edahab") return "eDahab";
  return "—";
}

export function isValidObjectIdString(value) {
  return typeof value === "string" && /^[a-fA-F0-9]{24}$/.test(value.trim());
}

export function isValidRentalPeriodString(value) {
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  return year >= 1 && month >= 1 && month <= 12;
}
