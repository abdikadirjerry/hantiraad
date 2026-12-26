import API from "./axios.js";
import { accountRequestConfig, requireAccountId } from "./accountContext.js";

const paymentFields = [
  "_id",
  "accountId",
  "provider",
  "outcome",
  "mode",
  "action",
  "amountCents",
  "currency",
  "sourcePlanCode",
  "sourcePlanVersion",
  "sourceMonthlyPriceCents",
  "targetPlanCode",
  "targetPlanVersion",
  "targetMonthlyPriceCents",
  "periodStartAt",
  "periodEndAt",
  "createdAt",
];
const paginationFields = ["page", "limit", "total", "totalPages"];
const MAX_PAYMENT_AMOUNT_CENTS = 10_000_000_000_000;

function primitiveFields(value, fields) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    fields
      .filter((field) => Object.hasOwn(value, field) && ["string", "number", "boolean"].includes(typeof value[field]))
      .map((field) => [field, value[field]]),
  );
}

function customerPayment(payment) {
  if (!payment || typeof payment !== "object" || Array.isArray(payment)) {
    return null;
  }
  return Object.fromEntries(
    paymentFields
      .filter(
        (field) =>
          Object.hasOwn(payment, field) &&
          (payment[field] === null ||
            ["string", "number", "boolean"].includes(typeof payment[field])),
      )
      .map((field) => [field, payment[field]]),
  );
}

function customerPaymentHistoryResponse(data) {
  if (Array.isArray(data)) return data.map(customerPayment);
  if (!data || typeof data !== "object") return null;
  return {
    ...(Object.hasOwn(data, "payments")
      ? {
          payments: Array.isArray(data.payments)
            ? data.payments.map(customerPayment)
            : null,
        }
      : {}),
    ...(Object.hasOwn(data, "pagination")
      ? { pagination: primitiveFields(data.pagination, paginationFields) }
      : {}),
  };
}

function customerMockPaymentResponse(data) {
  if (Array.isArray(data)) return data.map(customerPayment);
  if (!data || typeof data !== "object") return null;
  return {
    ...(Object.hasOwn(data, "payment")
      ? { payment: customerPayment(data.payment) }
      : {}),
    ...(typeof data.replayed === "boolean" ? { replayed: data.replayed } : {}),
    ...(typeof data.mode === "string" ? { mode: data.mode } : {}),
    ...(typeof data.code === "string" ? { code: data.code } : {}),
    ...(typeof data.message === "string" ? { message: data.message } : {}),
  };
}

function isValidPaymentSuccessResponse(data, {
  accountId,
  provider,
  targetPlanCode,
  outcome,
}) {
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    data.mode !== "MOCK/DEMO" ||
    typeof data.replayed !== "boolean"
  ) {
    return false;
  }

  const payment = data.payment;
  if (!payment || typeof payment !== "object" || Array.isArray(payment)) {
    return false;
  }

  const finiteNumber = (value) => typeof value === "number" && Number.isFinite(value);
  return (
    typeof payment._id === "string" &&
    /^[0-9a-fA-F]{24}$/.test(payment._id) &&
    payment.accountId === accountId &&
    ["zaad", "edahab"].includes(provider) &&
    payment.provider === provider &&
    outcome === "success" &&
    payment.outcome === "success" &&
    payment.mode === "MOCK/DEMO" &&
    ["purchase", "upgrade", "renewal", "scheduled_downgrade"].includes(payment.action) &&
    finiteNumber(payment.amountCents) &&
    payment.amountCents >= 0 &&
    payment.amountCents <= MAX_PAYMENT_AMOUNT_CENTS &&
    payment.currency === "USD" &&
    ["free", "pro", "agency"].includes(payment.sourcePlanCode) &&
    finiteNumber(payment.sourcePlanVersion) &&
    payment.sourcePlanVersion >= 1 &&
    finiteNumber(payment.sourceMonthlyPriceCents) &&
    payment.sourceMonthlyPriceCents >= 0 &&
    ["pro", "agency"].includes(targetPlanCode) &&
    payment.targetPlanCode === targetPlanCode &&
    finiteNumber(payment.targetPlanVersion) &&
    payment.targetPlanVersion >= 1 &&
    finiteNumber(payment.targetMonthlyPriceCents) &&
    payment.targetMonthlyPriceCents >= 1
  );
}

function invalidPaymentResponseError() {
  const error = new Error(
    "The payment response was invalid; the payment outcome is unknown. Do not retry until the payment is checked.",
  );
  error.code = "INVALID_PAYMENT_RESPONSE";
  return error;
}

function customerPaymentError(error) {
  const response = error?.response;
  const data = response?.data;
  if (!response || data === undefined || data === null) return error;

  const safeError = Object.create(Object.getPrototypeOf(error));
  Object.defineProperties(safeError, Object.getOwnPropertyDescriptors(error));
  const responseDescriptor = Object.getOwnPropertyDescriptor(safeError, "response");
  Object.defineProperty(safeError, "response", {
    configurable: true,
    enumerable: responseDescriptor?.enumerable ?? true,
    writable: true,
    value: { ...response, data: customerMockPaymentResponse(data) },
  });
  return safeError;
}

export async function fetchPlanCatalog() {
  const { data } = await API.get("/subscription/plans");
  return data;
}

export async function fetchSubscriptionOverview(accountId) {
  const { data } = await API.get(
    "/subscription/",
    accountRequestConfig(accountId),
  );
  return data;
}

export async function fetchSubscriptionPayments(accountId, { page, limit } = {}) {
  const selectedAccountId = requireAccountId(accountId);
  const { data } = await API.get("/subscription/payments", {
    params: { accountId: selectedAccountId, ...(page === undefined ? {} : { page }), ...(limit === undefined ? {} : { limit }) },
    ...accountRequestConfig(selectedAccountId),
  });
  return customerPaymentHistoryResponse(data);
}

export async function createMockPayment(
  accountId,
  { provider, targetPlanCode, outcome, idempotencyKey },
) {
  const selectedAccountId = requireAccountId(accountId);
  const config = accountRequestConfig(selectedAccountId);
  if (idempotencyKey !== undefined) {
    config.headers["Idempotency-Key"] = idempotencyKey;
  }
  try {
    const response = await API.post(
      "/subscription/payments",
      { provider, targetPlanCode, outcome },
      config,
    );
    if (
      response.status !== 200 ||
      !isValidPaymentSuccessResponse(response.data, {
        accountId: selectedAccountId,
        provider,
        targetPlanCode,
        outcome,
      })
    ) {
      throw invalidPaymentResponseError();
    }
    return customerMockPaymentResponse(response.data);
  } catch (error) {
    throw customerPaymentError(error);
  }
}

export async function cancelSubscription(accountId) {
  const { data } = await API.post(
    "/subscription/cancel",
    {},
    accountRequestConfig(accountId),
  );
  return data;
}

export async function scheduleFreeDowngrade(accountId) {
  const { data } = await API.post(
    "/subscription/downgrade",
    { targetPlanCode: "free" },
    accountRequestConfig(accountId),
  );
  return data;
}

export async function fetchFeaturedCredits(accountId) {
  const { data } = await API.get(
    "/subscription/credits",
    accountRequestConfig(accountId),
  );
  return data;
}

export async function consumeFeaturedCredit(
  accountId,
  propertyId,
  idempotencyKey,
) {
  const config = accountRequestConfig(accountId);
  if (idempotencyKey !== undefined) {
    config.headers["Idempotency-Key"] = idempotencyKey;
  }
  const { data } = await API.post(
    "/subscription/credits/consume",
    { propertyId },
    config,
  );
  return data;
}

export async function removeFeaturedStatus(accountId, propertyId) {
  const { data } = await API.delete(
    `/subscription/properties/${encodeURIComponent(propertyId)}/featured`,
    accountRequestConfig(accountId),
  );
  return data;
}
