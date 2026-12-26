import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";

import API from "../src/api/axios.js";
import {
  acceptAgencyInvitation,
  changeAgencyMemberRole,
  createAgency,
  createAgencyInvitation,
  fetchAgencyAccounts,
  fetchAgencyMembers,
  fetchAgencyOverview,
  fetchAgentAccountContexts,
  fetchMyInvitations,
  removeAgencyMember,
  reassignPropertyContact,
  revokeAgencyInvitation,
} from "../src/api/agency.js";
import {
  cancelSubscription,
  consumeFeaturedCredit,
  createMockPayment,
  fetchFeaturedCredits,
  fetchPlanCatalog,
  fetchSubscriptionOverview,
  fetchSubscriptionPayments,
  removeFeaturedStatus,
  scheduleFreeDowngrade,
} from "../src/api/subscriptions.js";
import { accountRequestConfig } from "../src/api/accountContext.js";
import { getApiErrorKey } from "../src/utils/localizedError.js";

const originalAdapter = API.defaults.adapter;
const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
let requests;

beforeEach(() => {
  requests = [];
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => null },
  });
  API.defaults.adapter = async (config) => {
    requests.push(config);
    return {
      data: {
        payment: {
          _id: "64f000000000000000000001",
          provider: "zaad",
          outcome: "success",
          amountCents: 1000,
          requestHash: "private-hash",
          idempotencyKey: "private-key",
          mockReference: "internal-reference",
          remainingPeriodSeconds: 300,
          calculatedFraction: "0.5",
        },
        payments: [],
        pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
      },
      status: 200,
      statusText: "OK",
      headers: {},
      config,
    };
  };
});

afterEach(() => {
  API.defaults.adapter = originalAdapter;
  if (originalLocalStorage) {
    Object.defineProperty(globalThis, "localStorage", originalLocalStorage);
  } else {
    delete globalThis.localStorage;
  }
});

const bodyOf = (request) =>
  typeof request.data === "string" ? JSON.parse(request.data) : request.data;

const validPaymentResponse = ({
  replayed = false,
  idempotencyKey = "payment-key-123",
  payment = {},
} = {}) => ({
  payment: {
    _id: "64f000000000000000000001",
    accountId: "agency-1",
    provider: "zaad",
    outcome: "success",
    mode: "MOCK/DEMO",
    action: "purchase",
    amountCents: 1000,
    currency: "USD",
    sourcePlanCode: "free",
    sourcePlanVersion: 1,
    sourceMonthlyPriceCents: 0,
    targetPlanCode: "pro",
    targetPlanVersion: 1,
    targetMonthlyPriceCents: 1000,
    idempotencyKey,
    requestHash: "private-hash",
    mockReference: "internal-reference",
    ...payment,
  },
  replayed,
  mode: "MOCK/DEMO",
});

async function assertInvalidPaymentSuccessResponse(data) {
  API.defaults.adapter = async (config) => ({
    data,
    status: 200,
    statusText: "OK",
    headers: {},
    config,
  });
  await assert.rejects(
    createMockPayment("agency-1", {
      provider: "zaad",
      targetPlanCode: "pro",
      outcome: "success",
    }),
    (error) => {
      assert.equal(error.code, "INVALID_PAYMENT_RESPONSE");
      assert.match(error.message, /outcome is unknown/i);
      return true;
    },
  );
}

test("subscription API wrappers use backend paths and explicit account context", async () => {
  await fetchPlanCatalog();
  await fetchSubscriptionOverview("personal-1");
  await fetchSubscriptionPayments("agency-1", { page: 3, limit: 10 });
  await cancelSubscription("personal-1");
  await scheduleFreeDowngrade("agency-1");
  await fetchFeaturedCredits("personal-1");
  await consumeFeaturedCredit("agency-1", "property-1", "credit-key-123");
  await removeFeaturedStatus("agency-1", "property-2");

  assert.deepEqual(
    requests.map(({ method, url }) => [method, url]),
    [
      ["get", "/subscription/plans"],
      ["get", "/subscription/"],
      ["get", "/subscription/payments"],
      ["post", "/subscription/cancel"],
      ["post", "/subscription/downgrade"],
      ["get", "/subscription/credits"],
      ["post", "/subscription/credits/consume"],
      ["delete", "/subscription/properties/property-2/featured"],
    ],
  );
  assert.equal(requests[1].headers["x-agent-account-id"], "personal-1");
  assert.equal(requests[2].headers["x-agent-account-id"], "agency-1");
  assert.deepEqual(requests[2].params, {
    accountId: "agency-1",
    page: 3,
    limit: 10,
  });
  assert.deepEqual(bodyOf(requests[4]), { targetPlanCode: "free" });
  assert.deepEqual(bodyOf(requests[6]), { propertyId: "property-1" });
  assert.equal(requests[6].headers["x-agent-account-id"], "agency-1");
  assert.equal(requests[7].headers["x-agent-account-id"], "agency-1");
});

test("mock payments preserve request contract, carry idempotency header, and omit internal fields", async () => {
  API.defaults.adapter = async (config) => {
    requests.push(config);
    return {
      data: validPaymentResponse(),
      status: 200,
      statusText: "OK",
      headers: {},
      config,
    };
  };
  const result = await createMockPayment("agency-1", {
    provider: "zaad",
    targetPlanCode: "pro",
    outcome: "success",
    idempotencyKey: "payment-key-123",
  });

  assert.equal(requests[0].url, "/subscription/payments");
  assert.equal(requests[0].headers["x-agent-account-id"], "agency-1");
  assert.equal(requests[0].headers["Idempotency-Key"], "payment-key-123");
  assert.deepEqual(bodyOf(requests[0]), {
    provider: "zaad",
    targetPlanCode: "pro",
    outcome: "success",
  });
  assert.deepEqual(result.payment, {
    _id: "64f000000000000000000001",
    accountId: "agency-1",
    provider: "zaad",
    outcome: "success",
    mode: "MOCK/DEMO",
    action: "purchase",
    amountCents: 1000,
    currency: "USD",
    sourcePlanCode: "free",
    sourcePlanVersion: 1,
    sourceMonthlyPriceCents: 0,
    targetPlanCode: "pro",
    targetPlanVersion: 1,
    targetMonthlyPriceCents: 1000,
  });
  for (const internalField of [
    "requestHash",
    "idempotencyKey",
    "mockReference",
    "remainingPeriodSeconds",
    "calculatedFraction",
  ]) {
    assert.equal(Object.hasOwn(result.payment, internalField), false);
  }
});

test("valid idempotent success replay resolves with the backend replay marker", async () => {
  API.defaults.adapter = async (config) => ({
    data: validPaymentResponse({
      replayed: true,
      idempotencyKey: "payment-replay-key",
    }),
    status: 200,
    statusText: "OK",
    headers: {},
    config,
  });
  const result = await createMockPayment("agency-1", {
    provider: "zaad",
    targetPlanCode: "pro",
    outcome: "success",
    idempotencyKey: "payment-replay-key",
  });
  assert.equal(result.replayed, true);
  assert.equal(result.payment._id, "64f000000000000000000001");
  assert.equal(result.payment.outcome, "success");
});

test("payment validator accepts lowercase and uppercase MongoDB ObjectId strings", async () => {
  for (const id of [
    "64f000000000000000000001",
    "64F000000000000000000001",
  ]) {
    API.defaults.adapter = async (config) => ({
      data: validPaymentResponse({ payment: { _id: id } }),
      status: 200,
      statusText: "OK",
      headers: {},
      config,
    });
    const result = await createMockPayment("agency-1", {
      provider: "zaad",
      targetPlanCode: "pro",
      outcome: "success",
    });
    assert.equal(result.payment._id, id);
  }
});

test("payment validator enforces ObjectId shape and amount schema boundaries", async () => {
  for (const id of [
    "",
    "64f00000000000000000000",
    "64f0000000000000000000000",
    "64f00000000000000000000g",
  ]) {
    await assertInvalidPaymentSuccessResponse({
      ...validPaymentResponse(),
      payment: { ...validPaymentResponse().payment, _id: id },
    });
  }

  for (const amountCents of [0, 10_000_000_000_000]) {
    API.defaults.adapter = async (config) => ({
      data: validPaymentResponse({ payment: { amountCents } }),
      status: 200,
      statusText: "OK",
      headers: {},
      config,
    });
    const result = await createMockPayment("agency-1", {
      provider: "zaad",
      targetPlanCode: "pro",
      outcome: "success",
    });
    assert.equal(result.payment.amountCents, amountCents);
  }

  for (const amountCents of [
    10_000_000_000_001,
    -1,
    NaN,
    Infinity,
    -Infinity,
    "1000",
    null,
    true,
  ]) {
    await assertInvalidPaymentSuccessResponse({
      ...validPaymentResponse(),
      payment: { ...validPaymentResponse().payment, amountCents },
    });
  }
});

for (const outcome of ["failed", "cancelled"]) {
  test(`${outcome} mock payment remains rejected with a safe, unmodified error response`, async () => {
    let originalError;
    let originalResponse;
    API.defaults.adapter = async (config) => {
      originalError = new Error(`Request failed with status code 402`);
      originalError.isAxiosError = true;
      originalError.code = "ERR_BAD_RESPONSE";
      originalError.config = config;
      originalResponse = {
        status: 402,
        statusText: "Payment Required",
        headers: {},
        config,
        data: {
          payment: {
            _id: "64f000000000000000000001",
            outcome,
            amountCents: 1000,
            requestHash: "private-hash",
            idempotencyKey: "private-key",
            mockReference: "internal-reference",
            remainingPeriodSeconds: 300,
            calculatedFraction: "0.5",
          },
          replayed: false,
          mode: "MOCK/DEMO",
        },
      };
      originalError.response = originalResponse;
      throw originalError;
    };

    let rejection;
    try {
      await createMockPayment("agency-1", {
        provider: "zaad",
        targetPlanCode: "pro",
        outcome,
        idempotencyKey: "payment-key-123",
      });
    } catch (error) {
      rejection = error;
    }

    assert.ok(rejection, "HTTP 402 must remain a rejected request");
    assert.notEqual(rejection, originalError);
    assert.equal(rejection.isAxiosError, true);
    assert.equal(rejection.code, "ERR_BAD_RESPONSE");
    assert.equal(rejection.response.status, 402);
    assert.notEqual(rejection.response, originalResponse);
    assert.equal(originalError.response, originalResponse);
    assert.equal(rejection.response.data.replayed, false);
    assert.equal(rejection.response.data.mode, "MOCK/DEMO");
    assert.deepEqual(rejection.response.data.payment, {
      _id: "64f000000000000000000001",
      outcome,
      amountCents: 1000,
    });
    assert.deepEqual(
      originalError.response.data.payment,
      {
        _id: "64f000000000000000000001",
        outcome,
        amountCents: 1000,
        requestHash: "private-hash",
        idempotencyKey: "private-key",
        mockReference: "internal-reference",
        remainingPeriodSeconds: 300,
        calculatedFraction: "0.5",
      },
      "the original Axios error response must not be mutated",
    );
  });
}

test("malformed payment objects in rejected responses are replaced safely", async () => {
  API.defaults.adapter = async (config) => {
    const error = new Error("Request failed with status code 402");
    error.isAxiosError = true;
    error.config = config;
    error.response = {
      status: 402,
      data: { payment: ["untrusted"], replayed: false, mode: "MOCK/DEMO" },
      config,
    };
    throw error;
  };

  await assert.rejects(
    createMockPayment("agency-1", {
      provider: "zaad",
      targetPlanCode: "pro",
      outcome: "failed",
    }),
    (error) => {
      assert.equal(error.response.status, 402);
      assert.equal(error.response.data.replayed, false);
      assert.equal(error.response.data.mode, "MOCK/DEMO");
      assert.equal(error.response.data.payment, null);
      return true;
    },
  );
});

test("top-level array payment responses reject because the backend returns an envelope object", async () => {
  await assertInvalidPaymentSuccessResponse([
    {
      _id: "64f000000000000000000001",
      outcome: "success",
      requestHash: "private-hash",
      mockReference: "private-reference",
    },
  ]);
});

test("HTTP 402 top-level payment arrays are projected without mutating the Axios error or response", async () => {
  const originalPayment = {
    _id: "64f000000000000000000002",
    outcome: "cancelled",
    requestHash: "private-hash",
    mockReference: "private-reference",
    idempotencyKey: "private-key",
  };
  let originalError;
  API.defaults.adapter = async (config) => {
    originalError = new Error("Payment Required");
    originalError.isAxiosError = true;
    originalError.config = config;
    originalError.response = {
      status: 402,
      statusText: "Payment Required",
      headers: { "x-request-id": "request-2" },
      config,
      data: [originalPayment],
    };
    throw originalError;
  };

  let rejection;
  try {
    await createMockPayment("agency-1", {
      provider: "edahab",
      targetPlanCode: "pro",
      outcome: "cancelled",
    });
  } catch (error) {
    rejection = error;
  }

  assert.ok(rejection);
  assert.notEqual(rejection, originalError);
  assert.equal(rejection.response.status, 402);
  assert.equal(rejection.response.statusText, "Payment Required");
  assert.equal(rejection.response.headers["x-request-id"], "request-2");
  assert.deepEqual(rejection.response.data, [
    { _id: "64f000000000000000000002", outcome: "cancelled" },
  ]);
  assert.equal(originalError.response.data[0], originalPayment);
  assert.equal(originalPayment.requestHash, "private-hash");
});

test("malformed nested payment responses reject instead of resolving as success", async () => {
  await assertInvalidPaymentSuccessResponse({
    payment: {
      _id: "64f000000000000000000003",
      accountId: "agency-1",
      provider: { requestHash: "private-hash" },
      outcome: "success",
      mode: "MOCK/DEMO",
      action: "purchase",
      amountCents: { internalProration: 50 },
      currency: "USD",
      sourcePlanCode: "free",
      sourcePlanVersion: 1,
      sourceMonthlyPriceCents: 0,
      targetPlanCode: "pro",
      targetPlanVersion: 1,
      targetMonthlyPriceCents: 1000,
      requestHash: "private-hash",
    },
    replayed: false,
    mode: "MOCK/DEMO",
  });
});

test("HTTP 200 primitive payment bodies reject with INVALID_PAYMENT_RESPONSE", async () => {
  for (const data of [
    "requestHash=private-hash; mockReference=private-reference",
    12345,
    true,
    false,
  ]) {
    await assertInvalidPaymentSuccessResponse(data);
  }
});

test("HTTP 402 primitive payment bodies are sanitized and remain rejected", async () => {
  for (const data of [
    "requestHash=private-hash; mockReference=private-reference",
    9876,
    true,
    false,
  ]) {
    let originalError;
    let originalResponse;
    API.defaults.adapter = async (config) => {
      originalError = new Error("Payment Required");
      originalError.isAxiosError = true;
      originalError.config = config;
      originalResponse = {
        status: 402,
        statusText: "Payment Required",
        headers: { "x-request-id": "primitive-402" },
        config,
        data,
      };
      originalError.response = originalResponse;
      throw originalError;
    };

    await assert.rejects(
      createMockPayment("agency-1", {
        provider: "edahab",
        targetPlanCode: "pro",
        outcome: "failed",
      }),
      (error) => {
        assert.notEqual(error, originalError);
        assert.notEqual(error.response, originalResponse);
        assert.equal(error.response.status, 402);
        assert.equal(error.response.statusText, "Payment Required");
        assert.equal(error.response.headers["x-request-id"], "primitive-402");
        assert.equal(error.response.data, null);
        assert.equal(originalError.response, originalResponse);
        assert.equal(originalResponse.data, data);
        return true;
      },
    );
  }
});

test("missing, null, and incomplete payment envelopes reject as malformed", async () => {
  await assertInvalidPaymentSuccessResponse(undefined);
  await assertInvalidPaymentSuccessResponse(null);
  await assertInvalidPaymentSuccessResponse({
    replayed: false,
    mode: "MOCK/DEMO",
  });
  await assertInvalidPaymentSuccessResponse({ mode: "MOCK/DEMO" });
  await assertInvalidPaymentSuccessResponse({
    payment: null,
    replayed: false,
    mode: "MOCK/DEMO",
  });
  await assertInvalidPaymentSuccessResponse({
    payment: "not-a-payment",
    replayed: false,
    mode: "MOCK/DEMO",
  });
  await assertInvalidPaymentSuccessResponse({
    payment: [],
    replayed: false,
    mode: "MOCK/DEMO",
  });
  await assertInvalidPaymentSuccessResponse({
    payment: {
      ...validPaymentResponse().payment,
      outcome: "failed",
    },
    replayed: false,
    mode: "MOCK/DEMO",
  });
  await assertInvalidPaymentSuccessResponse({
    ...validPaymentResponse(),
    payment: { ...validPaymentResponse().payment, accountId: "other-account" },
  });
  await assertInvalidPaymentSuccessResponse({
    ...validPaymentResponse(),
    payment: { ...validPaymentResponse().payment, provider: "edahab" },
  });
  await assertInvalidPaymentSuccessResponse({
    ...validPaymentResponse(),
    payment: { ...validPaymentResponse().payment, targetPlanCode: "agency" },
  });

  let originalError;
  API.defaults.adapter = async (config) => {
    originalError = new Error("Payment required");
    originalError.config = config;
    originalError.response = { status: 402, data: null, config };
    throw originalError;
  };
  await assert.rejects(
    createMockPayment("agency-1", {
      provider: "zaad",
      targetPlanCode: "pro",
      outcome: "failed",
    }),
    (error) => {
      assert.equal(error, originalError);
      assert.equal(error.response.status, 402);
      assert.equal(error.response.data, null);
      return true;
    },
  );
});

test("payment errors without a payment object preserve backend error metadata", async () => {
  API.defaults.adapter = async (config) => {
    const error = new Error("Request failed with status code 409");
    error.isAxiosError = true;
    error.config = config;
    error.response = {
      status: 409,
      data: {
        code: "IDEMPOTENCY_CONFLICT",
        message: "A payment or ledger request with this key already exists.",
      },
      config,
    };
    throw error;
  };

  await assert.rejects(
    createMockPayment("agency-1", {
      provider: "zaad",
      targetPlanCode: "pro",
      outcome: "success",
    }),
    (error) => {
      assert.equal(error.response.status, 409);
      assert.equal(error.response.data.code, "IDEMPOTENCY_CONFLICT");
      assert.equal(
        error.response.data.message,
        "A payment or ledger request with this key already exists.",
      );
      return true;
    },
  );
});

test("Agency API wrappers use exact paths, payloads, and account headers", async () => {
  await fetchAgentAccountContexts();
  await fetchAgencyAccounts();
  await createAgency("North Agency");
  await fetchAgencyOverview("agency-1");
  await fetchAgencyMembers("agency-1");
  await fetchMyInvitations();
  await createAgencyInvitation("agency-1", { email: "member@example.com", role: "admin" });
  await acceptAgencyInvitation("invite-1");
  await revokeAgencyInvitation("agency-1", "invite-1");
  await changeAgencyMemberRole("agency-1", "member-1", "member");
  await removeAgencyMember("agency-1", "member-1");
  await reassignPropertyContact("agency-1", "property-1", "user-1");

  assert.deepEqual(
    requests.map(({ method, url }) => [method, url]),
    [
      ["get", "/agent/accounts"],
      ["get", "/agency/accounts"],
      ["post", "/agency"],
      ["get", "/agency/"],
      ["get", "/agency/members"],
      ["get", "/agency/invitations/mine"],
      ["post", "/agency/invitations"],
      ["post", "/agency/invitations/invite-1/accept"],
      ["delete", "/agency/invitations/invite-1"],
      ["patch", "/agency/members/member-1"],
      ["delete", "/agency/members/member-1"],
      ["patch", "/agency/properties/property-1/contact"],
    ],
  );
  assert.deepEqual(bodyOf(requests[2]), { name: "North Agency" });
  assert.deepEqual(bodyOf(requests[6]), {
    email: "member@example.com",
    role: "admin",
  });
  assert.deepEqual(bodyOf(requests[9]), { role: "member" });
  assert.deepEqual(bodyOf(requests[11]), { contactUserId: "user-1" });
  for (const index of [3, 4, 6, 8, 9, 10, 11]) {
    assert.equal(requests[index].headers["x-agent-account-id"], "agency-1");
  }
});

test("account request configuration rejects missing context and API errors map to localized keys", () => {
  assert.throws(() => accountRequestConfig(undefined), /selected account ID is required/i);
  assert.throws(() => accountRequestConfig(""), /selected account ID is required/i);
  assert.equal(
    getApiErrorKey({ response: { data: { code: "ACCOUNT_FORBIDDEN" } } }),
    "errors.accountForbidden",
  );
  assert.equal(
    getApiErrorKey({ response: { data: { code: "ACCOUNT_INACTIVE" } } }),
    "errors.accountInactive",
  );
});
