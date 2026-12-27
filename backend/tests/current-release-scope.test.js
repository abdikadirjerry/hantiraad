const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (relative) => fs.readFileSync(path.join(__dirname, "..", relative), "utf8");

test("server does not mount payment, financial, or subscription APIs or expiry worker", () => {
  const server = read("server.js");
  for (const retired of ["financialRoutes", "propertyTransactionRoutes", "subscriptionRoutes", "adminSubscriptionRoutes", "startSubscriptionExpiryWorker"]) {
    assert.doesNotMatch(server, new RegExp(retired));
  }
  assert.doesNotMatch(server, /propertyTransferRoutes|property-transfers/);
  assert.match(server, /app\.use\("\/api", verificationRoutes\)/);
});

test("property archive and ownership transfer are outside active release scope", () => {
  const routes = read("routes/propertyRoutes.js");
  const server = read("server.js");
  assert.doesNotMatch(routes, /archived-properties|archivedAt|archiveReason|archivedBy/);
  assert.doesNotMatch(server, /propertyTransferRoutes|property-transfers/);
});

test("agent accounts no longer read or create subscriptions, while role permissions remain", () => {
  const accounts = read("services/agentAccountService.js");
  assert.doesNotMatch(accounts, /AgentSubscription|subscriptionBilling|AGENCY_PLAN_REQUIRED/);
  assert.match(accounts, /read: \["owner", "admin", "member"\]/);
  assert.match(accounts, /property: \["owner", "admin", "member"\]/);
  assert.doesNotMatch(accounts, /financial:|billing:/);
});

test("Agency membership and contact management have no paid-plan gate", () => {
  const agency = read("routes/agencyRoutes.js");
  assert.doesNotMatch(agency, /AgentSubscription|subscriptionBilling|AGENCY_PLAN_REQUIRED|requireAgencyPlan|AGENCY_SEAT_LIMIT/);
  assert.match(agency, /const isOwner =/);
});
