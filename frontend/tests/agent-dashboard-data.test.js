import { test } from "node:test";
import assert from "node:assert/strict";

import { parseAgentDashboardData } from "../src/utils/agentDashboardData.js";

const pagination = { page: 1, limit: 20, total: 1, totalPages: 1 };

test("parses inquiries from the paginated agent response", () => {
  const properties = [{ _id: "property-1" }];
  const inquiries = [{ _id: "inquiry-1", status: "pending" }];

  assert.deepEqual(
    parseAgentDashboardData(properties, {
      inquiries,
      pagination,
      summary: { pending: 1 },
    }),
    { properties, inquiries },
  );
});

test("accepts an empty paginated inquiry response", () => {
  const properties = [];

  assert.deepEqual(
    parseAgentDashboardData(properties, {
      inquiries: [],
      pagination: { ...pagination, total: 0, totalPages: 0 },
      summary: {},
    }),
    { properties, inquiries: [] },
  );
});

test("rejects malformed property or inquiry response data", () => {
  assert.equal(parseAgentDashboardData([], null), null);
  assert.equal(parseAgentDashboardData([], { inquiries: {} }), null);
  assert.equal(parseAgentDashboardData({}, { inquiries: [] }), null);
});
