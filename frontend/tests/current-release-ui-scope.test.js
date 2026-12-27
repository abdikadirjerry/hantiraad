import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = (file) => readFileSync(join(here, "../src", file), "utf8");

test("agent and admin dashboards do not expose financial or subscription navigation", () => {
  const agent = src("pages/AgentDashboard.jsx");
  const admin = src("pages/AdminDashboard.jsx");
  assert.doesNotMatch(agent, /PropertyFinanceAndTransfers|AgentSubscriptionPanel|id: "subscription"|id: "property-finance"/);
  assert.doesNotMatch(admin, /FinancialDashboard|AdminSubscriptionPanel|id: "financial"|id: "subscriptions"/);
});

test("property archive and ownership transfer are absent from active UI and API", () => {
  const agent = src("pages/AgentDashboard.jsx");
  const server = readFileSync(join(here, "../../backend/server.js"), "utf8");
  assert.doesNotMatch(agent, /property-operations|PropertyOperations|PropertyFinanceAndTransfers/);
  assert.doesNotMatch(server, /propertyTransferRoutes|propertyTransactionRoutes|subscriptionRoutes|financialRoutes/);
});

test("agency and verification workflows remain in the marketplace dashboards", () => {
  assert.match(src("pages/AgentDashboard.jsx"), /<AgencyWorkspace/);
  assert.match(src("pages/AdminDashboard.jsx"), /AdminVerificationPanel/);
});
