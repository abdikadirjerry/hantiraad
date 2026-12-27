import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import API from "../src/api/axios.js";
import { exportAdminSubscriptionPaymentsCsv } from "../src/api/adminSubscriptions.js";
import { listPropertyPayments } from "../src/api/propertyFinance.js";
import {
  fetchAdminVerificationRequests,
  requestVerificationBadge,
  reviewUserVerification,
} from "../src/api/verification.js";
import { createIdempotencyKeyController } from "../src/utils/idempotencyKeyController.js";
import {
  formatPaymentProviderLabel,
  formatSubscriptionAmountCents,
  isValidObjectIdString,
  isValidRentalPeriodString,
} from "../src/utils/moneyDisplay.js";
import { getApiErrorKey } from "../src/utils/localizedError.js";

const here = dirname(fileURLToPath(import.meta.url));
const readSrc = (rel) => readFileSync(join(here, "..", "src", rel), "utf8");

const originalAdapter = API.defaults.adapter;
let requests;

beforeEach(() => {
  requests = [];
  API.defaults.adapter = async (config) => {
    requests.push(config);
    return { data: {}, status: 200, statusText: "OK", headers: {}, config };
  };
});

afterEach(() => {
  API.defaults.adapter = originalAdapter;
});

test("AgentDashboard passes accounts to AgencyWorkspace and gates Property Finance label for Members", () => {
  const agentDashboard = readSrc("pages/AgentDashboard.jsx");
  assert.match(agentDashboard, /<AgencyWorkspace[\s\S]*?accounts=\{accountContext\.accounts\}/);
  assert.match(agentDashboard, /accountContext\.selectedAccount\?\.role === "member"/);
  assert.match(agentDashboard, /onPropertiesChanged=/);
});

test("idempotency key controller reuses keys on ambiguous errors and resets on definitive outcomes", () => {
  const controller = createIdempotencyKeyController();
  const payload = { propertyId: "p1", amountCents: "500" };
  const key1 = controller.getKey("payment:acc1", payload);
  assert.equal(controller.getKey("payment:acc1", payload), key1);

  // Ambiguous network error keeps the key.
  controller.settle("payment:acc1", new Error("Network down"));
  assert.equal(controller.getKey("payment:acc1", payload), key1);

  // Ambiguous 5xx error keeps the key.
  controller.settle("payment:acc1", { response: { status: 503 } });
  assert.equal(controller.getKey("payment:acc1", payload), key1);

  // Changed payload issues a new key.
  const key2 = controller.getKey("payment:acc1", { propertyId: "p1", amountCents: "600" });
  assert.notEqual(key2, key1);

  // Definitive 4xx clears the pending key.
  controller.settle("payment:acc1", { response: { status: 400 } });
  assert.notEqual(controller.getKey("payment:acc1", { propertyId: "p1", amountCents: "600" }), key2);

  // Success clears the pending key.
  const key3 = controller.getKey("payment:acc1", payload);
  controller.settle("payment:acc1", null);
  assert.notEqual(controller.getKey("payment:acc1", payload), key3);
});

test("money, provider, ObjectId, and rentalPeriod display helpers behave safely", () => {
  assert.equal(formatSubscriptionAmountCents(0, "USD", "en"), "$0.00");
  assert.equal(formatSubscriptionAmountCents(1000, "USD", "en"), "$10.00");
  assert.equal(formatSubscriptionAmountCents(2500, "USD", "en"), "$25.00");
  assert.equal(formatSubscriptionAmountCents("9009999999999877", "USD", "en"), "$90,099,999,999,998.77");
  assert.equal(formatSubscriptionAmountCents(1000, "EUR", "en"), "—");
  assert.equal(formatSubscriptionAmountCents(1.5, "USD", "en"), "—");

  assert.equal(formatPaymentProviderLabel("zaad"), "ZAAD");
  assert.equal(formatPaymentProviderLabel("edahab"), "eDahab");
  assert.equal(formatPaymentProviderLabel("other"), "—");

  assert.equal(isValidObjectIdString("64f000000000000000000001"), true);
  assert.equal(isValidObjectIdString("short-id"), false);

  assert.equal(isValidRentalPeriodString("2027-01"), true);
  assert.equal(isValidRentalPeriodString("2027-12"), true);
  assert.equal(isValidRentalPeriodString("2027-00"), false);
  assert.equal(isValidRentalPeriodString("2027-13"), false);
  assert.equal(isValidRentalPeriodString("2027-01-01"), false);
});

test("listPropertyPayments forwards supported filter query parameters", async () => {
  await listPropertyPayments("acc-1", 2, {
    propertyId: "prop-1",
    transactionType: "rent",
    paymentMethod: "ZAAD",
    fromDate: "2027-01-01",
    toDate: "2027-01-31",
    ignoredField: "nope",
  });

  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/property-transactions");
  assert.deepEqual(requests[0].params, {
    page: 2,
    limit: 25,
    propertyId: "prop-1",
    transactionType: "rent",
    paymentMethod: "ZAAD",
    fromDate: "2027-01-01",
    toDate: "2027-01-31",
  });
  assert.equal(requests[0].headers.toJSON()["x-agent-account-id"], "acc-1");
});

test("exportAdminSubscriptionPaymentsCsv passes filters, reads filename, and decodes Blob JSON errors", async () => {
  const csvBlob = new Blob(["a,b\n1,2"], { type: "text/csv" });
  API.defaults.adapter = async (config) => {
    requests.push(config);
    return {
      data: csvBlob,
      status: 200,
      statusText: "OK",
      headers: { "content-disposition": 'attachment; filename="payments-export.csv"' },
      config,
    };
  };

  const result = await exportAdminSubscriptionPaymentsCsv({
    accountId: "64f000000000000000000001",
    provider: "zaad",
    outcome: "success",
    from: "2027-01-01",
    to: "2027-01-31",
  });
  assert.equal(result.filename, "payments-export.csv");
  assert.equal(result.blob, csvBlob);
  assert.equal(requests[0].url, "/admin/subscription-payments/export");
  assert.equal(requests[0].responseType, "blob");
  assert.deepEqual(requests[0].params, {
    accountId: "64f000000000000000000001",
    provider: "zaad",
    outcome: "success",
    from: "2027-01-01",
    to: "2027-01-31",
  });

  // Simulate 413 EXPORT_LIMIT_EXCEEDED returned as JSON Blob.
  API.defaults.adapter = async () => {
    const err = new Error("Request failed with status code 413");
    err.response = {
      status: 413,
      data: new Blob([JSON.stringify({ code: "EXPORT_LIMIT_EXCEEDED", message: "Too many rows" })], { type: "application/json" }),
    };
    throw err;
  };

  await assert.rejects(
    exportAdminSubscriptionPaymentsCsv({ from: "2020-01-01" }),
    (error) => error.response?.data?.code === "EXPORT_LIMIT_EXCEEDED" &&
      getApiErrorKey(error) === "errors.exportLimitExceeded",
  );
});

test("verification API wrappers match backend verificationRoutes contract", async () => {
  await requestVerificationBadge("acc-pro-1");
  await fetchAdminVerificationRequests({ page: 2, limit: 15 });
  await reviewUserVerification("user-1", {
    action: "approved",
    reason: "  Verified documents  ",
    requestId: "req-1",
    accountId: "acc-pro-1",
  });

  assert.equal(requests[0].method, "post");
  assert.equal(requests[0].url, "/verification-requests");
  assert.equal(requests[0].headers.toJSON()["x-agent-account-id"], "acc-pro-1");

  assert.equal(requests[1].method, "get");
  assert.equal(requests[1].url, "/admin/verification-requests");
  assert.deepEqual(requests[1].params, { page: 2, limit: 15 });

  assert.equal(requests[2].method, "patch");
  assert.equal(requests[2].url, "/admin/users/user-1/verification");
  assert.deepEqual(JSON.parse(requests[2].data), {
    action: "approved",
    reason: "Verified documents",
    requestId: "req-1",
    accountId: "acc-pro-1",
  });
});

test("new Stage 8 / Phase 3 frontend error codes map to localized keys", () => {
  const cases = [
    ["EXPORT_LIMIT_EXCEEDED", "errors.exportLimitExceeded"],
    ["INVALID_PAYMENT_RESPONSE", "errors.invalidPaymentResponse"],
    ["VERIFICATION_PLAN_REQUIRED", "errors.verificationPlanRequired"],
    ["VERIFICATION_REQUEST_EXISTS", "errors.verificationRequestExists"],
    ["ACCOUNT_OWNER_REQUIRED", "errors.accountOwnerRequired"],
    ["INVITATION_NOT_FOUND", "errors.invitationNotFound"],
    ["MEMBER_NOT_FOUND", "errors.memberNotFound"],
    ["AGENT_REQUIRED", "errors.verificationAgentRequired"],
    ["REQUEST_REQUIRED", "errors.verificationRequestRequired"],
    ["USER_NOT_FOUND", "errors.userNotFound"],
  ];
  for (const [code, expectedKey] of cases) {
    assert.equal(getApiErrorKey({ response: { data: { code } } }), expectedKey, code);
  }
});

test("UI components include required Phase 3 safeguards and omit native confirms", () => {
  const finance = readSrc("components/PropertyFinanceAndTransfers.jsx");
  assert.doesNotMatch(finance, /globalThis\.confirm|window\.confirm/);
  assert.match(finance, /role="alertdialog"/);
  assert.match(finance, /createIdempotencyKeyController/);
  assert.match(finance, /rentalPeriod/);
  assert.match(finance, /isValidObjectIdString/);

  const txHistory = readSrc("components/AgentSubscriptionTransactions.jsx");
  assert.doesNotMatch(txHistory, /mockReference/);
  assert.match(txHistory, /paidDowngradeNotice/);
  assert.match(txHistory, /ambiguousWarning/);
  assert.match(txHistory, /formatSubscriptionAmountCents/);

  const subPanel = readSrc("components/AgentSubscriptionPanel.jsx");
  assert.match(subPanel, /consumeFeaturedCredit/);
  assert.match(subPanel, /removeFeaturedStatus/);
  assert.match(subPanel, /requestVerificationBadge/);

  const adminPanel = readSrc("components/AdminSubscriptionPanel.jsx");
  assert.match(adminPanel, /exportAdminSubscriptionPaymentsCsv/);
  assert.match(adminPanel, /formatPaymentProviderLabel/);
  assert.match(adminPanel, /setTimeout\(/);

  const adminDashboard = readSrc("pages/AdminDashboard.jsx");
  assert.match(adminDashboard, /visibility: visibilityFilter === "all" \? undefined : visibilityFilter/);
  assert.match(adminDashboard, /AdminVerificationPanel/);
  assert.match(adminDashboard, /adminVisibility\.hiddenBadge/);
  assert.match(adminDashboard, /FinancialDashboard/);
});
