const isMockPaymentEnabled = (env = process.env) =>
  env.NODE_ENV !== "production" && env.MOCK_SUBSCRIPTIONS_ENABLED === "true";

function assertMockPaymentEnabled(env = process.env) {
  if (env.NODE_ENV === "production") {
    const error = new Error("Mock subscription payments are disabled in production.");
    error.code = "MOCK_PAYMENTS_PRODUCTION_DISABLED";
    error.status = 403;
    throw error;
  }
  if (!isMockPaymentEnabled(env)) {
    const error = new Error("Mock subscription payments are not enabled.");
    error.code = "MOCK_PAYMENTS_DISABLED";
    error.status = 503;
    throw error;
  }
  return true;
}

module.exports = { isMockPaymentEnabled, assertMockPaymentEnabled };
