import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import API from "../src/api/axios.js";
import {
  acceptPropertyTransfer, archiveProperty, createPropertyAdjustment, createPropertyPayment,
  createPropertyRefund, initiatePropertyTransfer, listArchivedProperties,
  listPropertyPayments, listPropertyTransfers, relatedPropertyRecords,
} from "../src/api/propertyFinance.js";
import { readFileSync } from "node:fs";

const originalAdapter = API.defaults.adapter;
let requests;
beforeEach(() => {
  requests = [];
  API.defaults.headers.common["x-agent-account-id"] = "stale-context";
  API.defaults.adapter = async (config) => {
    requests.push({ method: config.method, url: config.url, headers: config.headers.toJSON(), data: config.data });
    return { data: {}, status: 200, statusText: "OK", headers: {}, config };
  };
});
afterEach(() => { API.defaults.adapter = originalAdapter; delete API.defaults.headers.common["x-agent-account-id"]; });

test("finance, archive, and transfer APIs carry the selected account and create idempotency keys", async () => {
  await listPropertyPayments("account-a", 2);
  await createPropertyPayment("account-a", { propertyId: "property-a", amountCents: "1250" }, "payment-key-123");
  await relatedPropertyRecords("account-a", "payment-a", 3);
  await createPropertyAdjustment("account-a", "payment-a", { amountCents: "-25" }, "adjust-key-123");
  await createPropertyRefund("account-a", "payment-a", { amountCents: "25" }, "refund-key-123");
  await listArchivedProperties("account-a");
  await archiveProperty("account-a", "property-a");
  await listPropertyTransfers("account-a");
  await initiatePropertyTransfer("account-a", { propertyId: "property-a", targetAccountId: "account-b" }, "transfer-key-123");
  await acceptPropertyTransfer("account-b", "transfer-a");
  assert.equal(requests.length, 10);
  for (const item of requests) assert.equal(item.headers["x-agent-account-id"], item.url.includes("/accept") ? "account-b" : "account-a");
  assert.equal(requests[1].headers["Idempotency-Key"], "payment-key-123");
  assert.equal(requests[3].headers["Idempotency-Key"], "adjust-key-123");
  assert.equal(requests[4].headers["Idempotency-Key"], "refund-key-123");
  assert.equal(requests[8].headers["Idempotency-Key"], "transfer-key-123");
  assert.equal(JSON.parse(requests[1].data).amountCents, "1250");
});

test("finance UI gates money by account role and keeps archived property history read-only", () => {
  const source = readFileSync(new URL("../src/components/PropertyFinanceAndTransfers.jsx", import.meta.url), "utf8");
  assert.match(source, /role === "owner" \|\| role === "admin"/);
  assert.match(source, /selectedPropertyActive \? <div/);
  assert.match(source, /refundableBalanceCents/);
  assert.match(source, /financialVersion|createPropertyRefund/);
});

test("PropertyFinanceAndTransfers separates initial load, refresh errors, and mutation errors", () => {
  const source = readFileSync(new URL("../src/components/PropertyFinanceAndTransfers.jsx", import.meta.url), "utf8");
  // Uses loadPropertyFinanceData (Promise.allSettled) so a secondary request failure does not block the payment form
  assert.match(source, /loadPropertyFinanceData\(/);
  assert.match(source, /executeWithSingleFlightLock\(/);
  assert.match(source, /runChildMutationAndRefresh\(/);
  assert.match(source, /paymentFormReady/);
  assert.match(source, /paymentsReady/);
  assert.match(source, /archivesReady/);
  assert.match(source, /transfersReady/);
  // Separates loadError and refreshError from mutation error & ambiguousWarning
  assert.match(source, /setLoadError\(/);
  assert.match(source, /setRefreshError\(/);
  assert.match(source, /openPayment\(selectedPayment,\s*1,\s*\{\s*isRefresh:\s*true\s*\}\)/);
  assert.match(source, /load\(\{\s*isRefresh:\s*true,\s*preserveRefreshError:\s*true\s*\}\)/);
  // Synchronous single-flight lock prevents rapid duplicate submissions
  assert.match(source, /submitLockRef/);
  // Transfer accept/reject do not send Idempotency-Key
  assert.doesNotMatch(source, /acceptPropertyTransfer\([^)]*idempotency/);
  assert.doesNotMatch(source, /rejectPropertyTransfer\([^)]*idempotency/);
});

test("runChildMutationAndRefresh settles idempotency on success even when refresh fails, and single-flight blocks duplicates", async () => {
  const { createIdempotencyKeyController } = await import("../src/utils/idempotencyKeyController.js");
  const { executeWithSingleFlightLock, runChildMutationAndRefresh } = await import("../src/utils/propertyFinanceHelpers.js");
  const idempotency = createIdempotencyKeyController();
  const lockRef = { current: false };

  // 1. Rapid concurrent submissions: second call is skipped by single-flight lock
  let postCount = 0;
  let releaseFirst;
  const firstGate = new Promise((resolve) => { releaseFirst = resolve; });
  const call1 = executeWithSingleFlightLock(lockRef, async () => {
    postCount += 1;
    await firstGate;
    return "first";
  });
  const call2 = executeWithSingleFlightLock(lockRef, async () => {
    postCount += 1;
    return "second";
  });
  releaseFirst();
  const [res1, res2] = await Promise.all([call1, call2]);
  assert.equal(res1.skipped, false);
  assert.equal(res2.skipped, true);
  assert.equal(postCount, 1);

  // 2. Successful adjustment followed by related-record refresh failure
  const adjBody = { amountCents: "500", adjustmentDate: "2026-12-27", reason: "Fee" };
  const adjScope = "adjustment:acc-1:pay-1";
  const adjResult = await runChildMutationAndRefresh({
    lockRef,
    kind: "adjustment",
    accountId: "acc-1",
    paymentId: "pay-1",
    body: adjBody,
    idempotency,
    scope: adjScope,
    createAdjustment: async () => ({ data: { id: "adj-1" } }),
    createRefund: async () => { throw new Error("unexpected"); },
    refreshRelated: async () => { throw new Error("Related records unavailable"); },
    refreshList: async () => ({ data: { payments: [] } }),
  });
  assert.equal(adjResult.skipped, false);
  assert.equal(adjResult.value.mutated, true);
  assert.equal(adjResult.value.relatedRefresh.status, "rejected");
  assert.equal(adjResult.value.listRefresh.status, "fulfilled");
  // Idempotency key was settled on mutation success and is not reused
  assert.notEqual(idempotency.getKey(adjScope, adjBody), adjResult.value.idempotencyKey);

  // 3. Successful refund followed by payment-list refresh failure
  const refBody = { amountCents: "500", refundDate: "2026-12-27", paymentMethod: "Cash", reason: "Overpaid" };
  const refScope = "refund:acc-1:pay-1";
  const refResult = await runChildMutationAndRefresh({
    lockRef,
    kind: "refund",
    accountId: "acc-1",
    paymentId: "pay-1",
    body: refBody,
    idempotency,
    scope: refScope,
    createAdjustment: async () => { throw new Error("unexpected"); },
    createRefund: async () => ({ data: { id: "ref-1" } }),
    refreshRelated: async () => ({ data: { records: [] } }),
    refreshList: async () => { throw new Error("Payment list unavailable"); },
  });
  assert.equal(refResult.skipped, false);
  assert.equal(refResult.value.mutated, true);
  assert.equal(refResult.value.relatedRefresh.status, "fulfilled");
  assert.equal(refResult.value.listRefresh.status, "rejected");
  assert.notEqual(idempotency.getKey(refScope, refBody), refResult.value.idempotencyKey);
});

test("sanitizePaymentFilters and loadPropertyFinanceData defer reversed dates and forward valid ranges", async () => {
  const { sanitizePaymentFilters, loadPropertyFinanceData } = await import("../src/utils/propertyFinanceHelpers.js");

  assert.equal(sanitizePaymentFilters({ fromDate: "2026-12-31", toDate: "2026-12-01" }).valid, false);
  assert.equal(sanitizePaymentFilters({ fromDate: "2026-12-01", toDate: "2026-12-31" }).valid, true);
  assert.equal(sanitizePaymentFilters({ fromDate: "2026-12-01", toDate: "" }).valid, true);

  let paymentsCalls = 0;
  const deferred = await loadPropertyFinanceData({
    accountId: "acc-1",
    canManageFinance: true,
    canTransfer: false,
    paymentPage: 1,
    filters: { fromDate: "2026-12-31", toDate: "2026-12-01" },
    listPayments: async () => { paymentsCalls += 1; return { data: { payments: [] } }; },
    listArchives: async () => ({ data: [] }),
    listTransfers: async () => ({ data: { transfers: [] } }),
  });
  assert.equal(deferred.datesValid, false);
  assert.equal(paymentsCalls, 0);
  assert.equal(deferred.paymentsResult.status, "fulfilled");
  assert.equal(deferred.paymentsResult.value, null);

  const valid = await loadPropertyFinanceData({
    accountId: "acc-1",
    canManageFinance: true,
    canTransfer: false,
    paymentPage: 1,
    filters: { fromDate: "2026-12-01", toDate: "2026-12-31" },
    listPayments: async () => { paymentsCalls += 1; return { data: { payments: [] } }; },
    listArchives: async () => ({ data: [] }),
    listTransfers: async () => ({ data: { transfers: [] } }),
  });
  assert.equal(valid.datesValid, true);
  assert.equal(paymentsCalls, 1);
  assert.equal(valid.paymentsResult.status, "fulfilled");
});
