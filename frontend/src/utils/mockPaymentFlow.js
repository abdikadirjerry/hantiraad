import { createMockPayment } from "../api/subscriptions.js";

function newIdempotencyKey() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `mock-payment-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function createMockPaymentAttemptController(createPayment = createMockPayment) {
  let running = false;
  let pending = null;

  return {
    reset() {
      pending = null;
    },
    async submit({ accountId, provider, targetPlanCode, outcome }) {
      if (running) return { status: "duplicate" };
      if (
        typeof accountId !== "string" || !accountId.trim() ||
        !["zaad", "edahab"].includes(provider) ||
        typeof targetPlanCode !== "string" || !targetPlanCode ||
        !["success", "failed", "cancelled"].includes(outcome)
      ) return { status: "selection-required" };

      const signature = JSON.stringify({ accountId, provider, targetPlanCode, outcome });
      if (pending?.signature !== signature) pending = { signature, key: newIdempotencyKey() };
      running = true;
      try {
        const result = await createPayment(accountId, {
          provider,
          targetPlanCode,
          outcome,
          idempotencyKey: pending.key,
        });
        pending = null;
        return { status: "success", payment: result?.payment };
      } catch (error) {
        const payment = error?.response?.data?.payment;
        if (error?.response?.status === 402 && payment && ["failed", "cancelled"].includes(payment.outcome)) {
          pending = null;
          return { status: payment.outcome, payment };
        }
        return { status: "error", error, idempotencyKey: pending.key };
      } finally {
        running = false;
      }
    },
  };
}
