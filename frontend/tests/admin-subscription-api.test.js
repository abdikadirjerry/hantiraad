import { afterEach, test } from "node:test";
import assert from "node:assert/strict";

import API from "../src/api/axios.js";
import {
  fetchAdminSubscriptionPayments,
  fetchAdminSubscriptions,
} from "../src/api/adminSubscriptions.js";

const originalAdapter = API.defaults.adapter;

afterEach(() => {
  API.defaults.adapter = originalAdapter;
});

test("Admin subscription wrappers send only backend-supported filters and pagination", async () => {
  const requests = [];
  API.defaults.adapter = async (config) => {
    requests.push(config);
    return { data: { subscriptions: [], payments: [], pagination: { page: 2, limit: 20, total: 0, totalPages: 0 } }, status: 200, statusText: "OK", headers: {}, config };
  };

  await fetchAdminSubscriptions({ page: 2, limit: 20, search: "Somali Agency", planCode: "agency", status: "active", accountType: "agency" });
  await fetchAdminSubscriptionPayments({ page: 3, limit: 10, accountId: "64f000000000000000000001", provider: "edahab", outcome: "failed" });

  assert.deepEqual(requests.map(({ url }) => url), ["/admin/subscriptions", "/admin/subscription-payments"]);
  assert.deepEqual(requests[0].params, { page: 2, limit: 20, search: "Somali Agency", planCode: "agency", status: "active", accountType: "agency" });
  assert.deepEqual(requests[1].params, { page: 3, limit: 10, accountId: "64f000000000000000000001", provider: "edahab", outcome: "failed" });
});
