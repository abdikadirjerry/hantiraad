import { test } from "node:test";
import assert from "node:assert/strict";

import { createMockPaymentAttemptController } from "../src/utils/mockPaymentFlow.js";

function deferred() {
  let resolve;
  const promise = new Promise((resolvePromise) => { resolve = resolvePromise; });
  return { promise, resolve };
}

const paymentRequest = (overrides = {}) => ({
  accountId: "account-1",
  provider: "zaad",
  targetPlanCode: "pro",
  outcome: "success",
  ...overrides,
});

test("mock payment attempt requires explicit account, provider, target, and outcome", async () => {
  let calls = 0;
  const controller = createMockPaymentAttemptController(async () => { calls += 1; });
  assert.equal((await controller.submit(paymentRequest({ outcome: "" }))).status, "selection-required");
  assert.equal((await controller.submit(paymentRequest({ accountId: null }))).status, "selection-required");
  assert.equal(calls, 0);
});

test("mock payment attempts prevent duplicates and preserve idempotency key on safe retry", async () => {
  const pending = deferred();
  const calls = [];
  const controller = createMockPaymentAttemptController(async (_accountId, payload) => {
    calls.push(payload);
    if (calls.length === 1) return pending.promise;
    return { payment: { _id: "64f000000000000000000001" } };
  });
  const first = controller.submit(paymentRequest());
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal((await controller.submit(paymentRequest())).status, "duplicate");
  pending.resolve({ payment: {} });
  assert.equal((await first).status, "success");

  const unknownController = createMockPaymentAttemptController(async (_accountId, payload) => {
    calls.push(payload);
    if (calls.length === 2) throw new Error("network unavailable");
    return { payment: { _id: "64f000000000000000000002" } };
  });
  const failed = await unknownController.submit(paymentRequest());
  const retried = await unknownController.submit(paymentRequest());
  assert.equal(failed.status, "error");
  assert.equal(retried.status, "success");
  assert.equal(calls.at(-2).idempotencyKey, calls.at(-1).idempotencyKey);
});

test("failed and cancelled HTTP 402 outcomes remain final non-success results", async () => {
  for (const outcome of ["failed", "cancelled"]) {
    const controller = createMockPaymentAttemptController(async () => {
      throw Object.assign(new Error("Payment outcome"), {
        response: { status: 402, data: { payment: { outcome } } },
      });
    });
    assert.equal((await controller.submit(paymentRequest({ outcome }))).status, outcome);
  }
});
