import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import API from "../src/api/axios.js";
import {
  canRenderAgentSubscriptionPanel,
  createOwnerSubscriptionActionRunner,
  getOwnerSubscriptionActions,
  getSubscriptionDashboardStateForContext,
  isSubscriptionContextCurrent,
  loadAgentSubscriptionDashboard,
  projectAgentSubscriptionPanelData,
} from "../src/hooks/useAgentSubscriptionDashboard.js";

const originalAdapter = API.defaults.adapter;
let requests;

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function waitForRequests(expectedCount) {
  while (requests.length < expectedCount) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

const bodyOf = (request) =>
  typeof request.data === "string" ? JSON.parse(request.data) : request.data;

const catalog = {
  currency: "USD",
  plans: [{ code: "free", monthlyPriceCents: 0, activeListings: 3 }],
};
const overview = {
  account: { _id: "personal-1", type: "personal", role: "owner" },
  plan: { code: "free", activeListings: 3, imagesPerProperty: 5, videoEnabled: false },
  effectiveReason: "free",
  subscription: { planCode: "free", status: "free" },
  usage: { activeListings: 1, listingLimit: 3, featuredCredits: 0 },
};
const credits = {
  balance: 0,
  granted: 0,
  consumed: 0,
  periodStartAt: null,
  periodEndAt: null,
};

beforeEach(() => {
  requests = [];
  API.defaults.adapter = async (config) => {
    requests.push(config);
    const dataByUrl = {
      "/subscription/plans": catalog,
      "/subscription/": overview,
      "/subscription/credits": credits,
    };
    return {
      data: dataByUrl[config.url],
      status: 200,
      statusText: "OK",
      headers: {},
      config,
    };
  };
});

afterEach(() => {
  API.defaults.adapter = originalAdapter;
});

test("subscription dashboard loader fetches backend data with the selected account context", async () => {
  const result = await loadAgentSubscriptionDashboard("personal-1");

  assert.equal(result.status, "ready");
  assert.equal(result.catalog, catalog);
  assert.equal(result.overview, overview);
  assert.equal(result.credits, credits);
  assert.deepEqual(
    requests.map(({ url }) => url).sort(),
    ["/subscription/", "/subscription/credits", "/subscription/plans"].sort(),
  );
  for (const request of requests.filter(({ url }) => url !== "/subscription/plans")) {
    assert.equal(request.headers["x-agent-account-id"], "personal-1");
  }
});

test("panel projection preserves prices and entitlements returned by the catalog", async () => {
  const serverCatalog = {
    currency: "USD",
    plans: [
      {
        code: "agency",
        monthlyPriceCents: 4375,
        activeListings: 87,
        imagesPerProperty: 9,
        videoEnabled: true,
        featuredCredits: 6,
        accounts: 4,
      },
    ],
  };
  API.defaults.adapter = async (config) => ({
    data: config.url === "/subscription/plans"
      ? serverCatalog
      : config.url === "/subscription/"
        ? overview
        : credits,
    status: 200,
    statusText: "OK",
    headers: {},
    config,
  });

  const state = await loadAgentSubscriptionDashboard("agency-1");
  const data = projectAgentSubscriptionPanelData(state);

  assert.equal(data.currency, "USD");
  assert.deepEqual(data.plans, serverCatalog.plans);
  assert.equal(data.plans[0].monthlyPriceCents, 4375);
  assert.equal(data.plans[0].activeListings, 87);
  assert.equal(data.plans[0].imagesPerProperty, 9);
  assert.equal(data.plans[0].videoEnabled, true);
  assert.equal(data.plans[0].featuredCredits, 6);
  assert.equal(data.plans[0].accounts, 4);
});

test("subscription dashboard loader does not send account requests without selected context", async () => {
  assert.deepEqual(await loadAgentSubscriptionDashboard(null), { status: "idle" });
  assert.deepEqual(await loadAgentSubscriptionDashboard("  "), { status: "idle" });
  assert.equal(requests.length, 0);
});

test("subscription dashboard loader discards successful responses after context changes", async () => {
  let current = true;
  const pending = [];
  API.defaults.adapter = (config) => {
    requests.push(config);
    const request = deferred();
    pending.push({ config, request });
    return request.promise;
  };
  const resultPromise = loadAgentSubscriptionDashboard("personal-1", {
    isCurrent: () => current,
  });
  await waitForRequests(3);
  current = false;
  for (const { config, request } of pending) {
    request.resolve({
      data: config.url === "/subscription/plans"
        ? catalog
        : config.url === "/subscription/"
          ? overview
          : credits,
      status: 200,
      statusText: "OK",
      headers: {},
      config,
    });
  }

  assert.deepEqual(await resultPromise, { status: "stale" });
});

test("subscription dashboard loader discards failures after context changes", async () => {
  let current = true;
  const pending = [];
  API.defaults.adapter = (config) => {
    requests.push(config);
    const request = deferred();
    pending.push({ config, request });
    return request.promise;
  };

  const resultPromise = loadAgentSubscriptionDashboard("personal-1", {
    isCurrent: () => current,
  });
  await waitForRequests(3);
  current = false;
  for (const { config, request } of pending) {
    request.reject(Object.assign(new Error("Account access was revoked."), {
      response: { status: 403, data: { code: "ACCOUNT_FORBIDDEN" }, config },
    }));
  }

  assert.deepEqual(await resultPromise, { status: "stale" });
});

test("subscription scope comparison requires matching account ID and revision", () => {
  const snapshot = { accountId: "agency-1", revision: 4 };
  assert.equal(isSubscriptionContextCurrent(snapshot, "agency-1", 4), true);
  assert.equal(isSubscriptionContextCurrent(snapshot, "personal-1", 4), false);
  assert.equal(isSubscriptionContextCurrent(snapshot, "agency-1", 5), false);
});

test("credit detail failures leave the authoritative overview available", async () => {
  API.defaults.adapter = async (config) => {
    requests.push(config);
    if (config.url === "/subscription/credits") {
      throw Object.assign(new Error("Credits unavailable."), {
        response: { status: 503, data: { code: "SERVER_ERROR" }, config },
      });
    }
    return {
      data: config.url === "/subscription/plans" ? catalog : overview,
      status: 200,
      statusText: "OK",
      headers: {},
      config,
    };
  };

  const result = await loadAgentSubscriptionDashboard("agency-1");

  assert.equal(result.status, "ready");
  assert.equal(result.overview, overview);
  assert.equal(result.credits, null);
  assert.equal(result.creditsError.response.status, 503);
  const panelData = projectAgentSubscriptionPanelData(result);
  assert.equal(panelData.usage.activeListings, overview.usage.activeListings);
  assert.equal(panelData.credits.balance, overview.usage.featuredCredits);
  assert.equal(panelData.credits.granted, null);
  assert.equal(panelData.credits.error.response.status, 503);
});

test("panel state never exposes data from a different account or revision", () => {
  const oldOverview = { account: { _id: "personal-1" } };
  const oldState = {
    status: "ready",
    accountId: "personal-1",
    revision: 3,
    requestVersion: 0,
    enabled: true,
    overview: oldOverview,
  };

  const afterAccountSwitch = getSubscriptionDashboardStateForContext(
    oldState,
    "agency-1",
    4,
  );
  const afterSameAccountRevisionChange = getSubscriptionDashboardStateForContext(
    oldState,
    "personal-1",
    4,
  );
  assert.equal(afterAccountSwitch.status, "loading");
  assert.equal(Object.hasOwn(afterAccountSwitch, "overview"), false);
  assert.equal(afterSameAccountRevisionChange.status, "loading");
  assert.equal(Object.hasOwn(afterSameAccountRevisionChange, "overview"), false);
});

test("same-account refresh keeps only that account's snapshot while refreshing", () => {
  const state = {
    status: "ready",
    accountId: "agency-1",
    revision: 8,
    enabled: true,
    overview: { account: { _id: "agency-1" } },
  };
  const refreshing = getSubscriptionDashboardStateForContext(
    { ...state, status: "refreshing" },
    "agency-1",
    8,
  );

  assert.equal(refreshing.status, "refreshing");
  assert.equal(refreshing.overview.account._id, "agency-1");
});

test("Owner billing actions require explicit confirmation and use the selected account", async () => {
  const ownerAccount = { _id: "agency-1", type: "agency", role: "owner", status: "active" };
  for (const [action, expectedUrl, expectedBody] of [
    ["cancel", "/subscription/cancel", {}],
    ["downgrade-free", "/subscription/downgrade", { targetPlanCode: "free" }],
  ]) {
    requests = [];
    API.defaults.adapter = async (config) => {
      requests.push(config);
      return {
        data: { subscription: { ...overview.subscription, cancelAtPeriodEnd: true } },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      };
    };
    let refreshedContext;
    const runAction = createOwnerSubscriptionActionRunner();
    const params = {
      account: ownerAccount,
      revision: 9,
      action,
      isCurrent: () => true,
      refresh: async (snapshot) => {
        refreshedContext = snapshot;
        return { status: "ready" };
      },
    };

    assert.equal((await runAction(params)).status, "confirmation-required");
    assert.equal(requests.length, 0);

    const result = await runAction({ ...params, confirmed: true });
    assert.equal(result.status, "success");
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, expectedUrl);
    assert.deepEqual(bodyOf(requests[0]), expectedBody);
    assert.equal(requests[0].headers["x-agent-account-id"], "agency-1");
    assert.deepEqual(refreshedContext, { accountId: "agency-1", revision: 9 });
  }
  assert.equal(requests.some(({ url }) => url === "/subscription/payments"), false);
});

test("panel requires a confirmation dialog before calling the action runner", () => {
  const panel = readFileSync(
    new URL("../src/components/AgentSubscriptionPanel.jsx", import.meta.url),
    "utf8",
  );
  assert.match(panel, /onClick=\{\(\) => setConfirmationAction\("cancel"\)\}/);
  assert.match(panel, /onClick=\{\(\) => setConfirmationAction\("downgrade-free"\)\}/);
  assert.match(panel, /role="dialog"[\s\S]*?aria-modal="true"/);
  assert.match(panel, /onClick=\{handleConfirmedAction\}/);
  assert.match(panel, /confirmed: true/);
  assert.match(panel, /actionRefreshFailed/);
  assert.match(panel, /cancelSucceeded/);
});

test("Agency Admin, Agency Member, and global Admin contexts cannot run billing actions", async () => {
  const runAction = createOwnerSubscriptionActionRunner();
  API.defaults.adapter = async (config) => {
    requests.push(config);
    return { data: {}, status: 200, statusText: "OK", headers: {}, config };
  };

  for (const account of [
    { _id: "agency-admin", type: "agency", role: "admin", status: "active" },
    { _id: "agency-member", type: "agency", role: "member", status: "active" },
    null,
  ]) {
    const result = await runAction({
      account,
      revision: 1,
      action: "cancel",
      confirmed: true,
      refresh: async () => ({ status: "ready" }),
    });
    assert.equal(result.status, "permission-denied");
  }
  assert.equal(requests.length, 0);
});

test("scheduled cancellation or Free downgrade suppresses duplicate billing actions", () => {
  const owner = { _id: "agency-1", type: "agency", role: "owner", status: "active" };
  const paidOverview = {
    effectiveReason: "paid_period",
    plan: { code: "agency" },
    subscription: { periodEndAt: "backend-provided-period-end" },
  };
  assert.deepEqual(getOwnerSubscriptionActions(owner, paidOverview), {
    owner: true,
    alreadyScheduled: false,
    canCancel: true,
    canScheduleFree: true,
  });

  for (const subscription of [
    { ...paidOverview.subscription, cancelAtPeriodEnd: true },
    { ...paidOverview.subscription, scheduledPlanCode: "free" },
  ]) {
    assert.deepEqual(
      getOwnerSubscriptionActions(owner, { ...paidOverview, subscription }),
      {
        owner: true,
        alreadyScheduled: true,
        canCancel: false,
        canScheduleFree: false,
      },
    );
  }
  assert.equal(
    getOwnerSubscriptionActions({ ...owner, role: "admin" }, paidOverview).canCancel,
    false,
  );
});

test("duplicate action submissions are blocked while the first request is pending", async () => {
  const request = deferred();
  API.defaults.adapter = (config) => {
    requests.push(config);
    return request.promise;
  };
  const runAction = createOwnerSubscriptionActionRunner();
  const params = {
    account: { _id: "agency-1", type: "agency", role: "owner", status: "active" },
    revision: 2,
    action: "cancel",
    confirmed: true,
    isCurrent: () => true,
    refresh: async () => ({ status: "ready" }),
  };
  const pendingAction = runAction(params);
  await waitForRequests(1);
  assert.equal((await runAction(params)).status, "duplicate");
  assert.equal(requests.length, 1);
  request.resolve({
    data: { subscription: overview.subscription },
    status: 200,
    statusText: "OK",
    headers: {},
    config: requests[0],
  });
  assert.equal((await pendingAction).status, "success");
});

test("successful mutation followed by failed refresh reports success and refresh failure separately", async () => {
  API.defaults.adapter = async (config) => {
    requests.push(config);
    return { data: { subscription: {} }, status: 200, statusText: "OK", headers: {}, config };
  };
  const refreshError = Object.assign(new Error("Latest overview unavailable."), {
    response: { status: 503, data: { code: "SERVER_ERROR" } },
  });
  const result = await createOwnerSubscriptionActionRunner()({
    account: { _id: "personal-1", type: "personal", role: "owner", status: "active" },
    revision: 3,
    action: "downgrade-free",
    confirmed: true,
    isCurrent: () => true,
    refresh: async () => ({ status: "error", resource: "overview", error: refreshError }),
  });

  assert.equal(result.status, "success-refresh-error");
  assert.equal(result.error, refreshError);
  assert.equal(requests[0].headers["x-agent-account-id"], "personal-1");
});

test("failed mutation does not refresh or report success", async () => {
  const mutationError = Object.assign(new Error("No active paid period."), {
    response: { status: 409, data: { code: "NO_ACTIVE_PAID_PERIOD" } },
  });
  API.defaults.adapter = async (config) => {
    requests.push(config);
    throw mutationError;
  };
  let refreshCalls = 0;
  const result = await createOwnerSubscriptionActionRunner()({
    account: { _id: "agency-1", type: "agency", role: "owner", status: "active" },
    revision: 4,
    action: "cancel",
    confirmed: true,
    isCurrent: () => true,
    refresh: async () => { refreshCalls += 1; return { status: "ready" }; },
  });

  assert.equal(result.status, "mutation-error");
  assert.equal(result.error.response.data.code, "NO_ACTIVE_PAID_PERIOD");
  assert.equal(refreshCalls, 0);
});

test("subscription panel requires a selected active account for a global Agent role", () => {
  for (const membershipRole of ["owner", "admin", "member"]) {
    assert.equal(
      canRenderAgentSubscriptionPanel("agent", {
        _id: "agency-1",
        status: "active",
        role: membershipRole,
      }, "agency-1"),
      true,
      `${membershipRole} account context should be viewable`,
    );
  }

  assert.equal(canRenderAgentSubscriptionPanel("admin", null, null), false);
  assert.equal(canRenderAgentSubscriptionPanel("agent", null, null), false);
  assert.equal(
    canRenderAgentSubscriptionPanel("agent", {
      _id: "inactive-1",
      status: "inactive",
      role: "owner",
    }, "inactive-1"),
    false,
  );
  assert.equal(
    canRenderAgentSubscriptionPanel("agent", {
      _id: "agency-1",
      status: "active",
      role: "owner",
    }, "personal-1"),
    false,
  );
});

test("AgentDashboard integrates a scoped Subscription tab without changing existing tabs", () => {
  const source = readFileSync(
    new URL("../src/pages/AgentDashboard.jsx", import.meta.url),
    "utf8",
  );

  assert.match(source, /id: "subscription"[\s\S]{0,120}label: tr\("Rukunka", "Subscription"\)/);
  assert.match(source, /activeTab === "subscription" && dashboardRole === "agent"/);
  assert.match(source, /canRenderAgentSubscriptionPanel\([\s\S]*?accountContext\.selectedAccountId/);
  assert.match(source, /<AgentSubscriptionPanel[\s\S]*?accountId=\{accountContext\.selectedAccountId\}[\s\S]*?account=\{accountContext\.selectedAccount\}[\s\S]*?revision=\{accountContext\.revision\}[\s\S]*?properties=\{myProperties\}/);
  assert.match(source, /activeTab === "add"/);
  assert.match(source, /activeTab === "list"/);
  assert.match(source, /activeTab === "inquiries"/);
});
