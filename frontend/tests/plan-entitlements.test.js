import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  FALLBACK_PROPERTY_IMAGE_LIMIT,
  GLOBAL_MAX_PROPERTY_IMAGES,
  getPropertyImageLimit,
} from "../src/utils/planEntitlements.js";
import {
  agentAccountReducer,
  createAgentAccountState,
} from "../src/utils/agentAccountContext.js";
import translations from "../src/translations/translations.js";
import { getApiErrorKey, getApiErrorMessage } from "../src/utils/localizedError.js";

const sourceRoot = fileURLToPath(new URL("../src/", import.meta.url));
const makeT = (language) => (key) =>
  key.split(".").reduce((current, part) => current?.[part], translations[language]) ?? key;
const error = (code, planCode, limit) => ({
  response: { data: { code, details: { planCode, limit } } },
});

test("effective account limits set image capacity for Free, Pro, and Agency", () => {
  const plans = [
    { effectivePlan: "free", limits: { imagesPerProperty: 5 } },
    { effectivePlan: "pro", limits: { imagesPerProperty: 10 } },
    { effectivePlan: "agency", limits: { imagesPerProperty: 10 } },
  ];
  assert.deepEqual(plans.map(getPropertyImageLimit), [5, 10, 10]);
});

test("image limit uses a safe five-image fallback and never exceeds the global cap", () => {
  assert.equal(FALLBACK_PROPERTY_IMAGE_LIMIT, 5);
  assert.equal(GLOBAL_MAX_PROPERTY_IMAGES, 10);
  assert.equal(getPropertyImageLimit(null), 5);
  assert.equal(getPropertyImageLimit({ limits: {} }), 5);
  assert.equal(getPropertyImageLimit({ limits: { imagesPerProperty: 0 } }), 5);
  assert.equal(getPropertyImageLimit({ limits: { imagesPerProperty: 25 } }), 10);
});

test("AgentDashboard uses the dynamic cap for every image control and limit message", () => {
  const source = readFileSync(`${sourceRoot}/pages/AgentDashboard.jsx`, "utf8");
  assert.match(source, /getPropertyImageLimit\(selectedAccount\)/);
  assert.match(source, /maxImages - existingImages\.length - newImages\.length/);
  assert.match(source, /\$\{maxImages\} images/);
  assert.match(source, /\/\{maxImages\}/);
  assert.doesNotMatch(source, /MAX_IMAGES\s*=\s*5/);
  assert.doesNotMatch(source, /total limit is 5|xadka guud waa 5/i);
});

test("switching account contexts immediately uses only the selected account limit", () => {
  const personal = {
    _id: "personal-1", type: "personal", role: "owner", status: "active",
    effectivePlan: "free", limits: { imagesPerProperty: 5 },
  };
  const agency = {
    _id: "agency-1", type: "agency", role: "admin", status: "active",
    effectivePlan: "agency", limits: { imagesPerProperty: 10 },
  };
  let state = agentAccountReducer(createAgentAccountState(), {
    type: "load-success", payload: { accounts: [personal, agency] },
  });
  let selected = state.accounts.find(({ _id }) => _id === state.selectedAccountId);
  assert.equal(getPropertyImageLimit(selected), 5);
  state = agentAccountReducer(state, { type: "select", accountId: "agency-1" });
  selected = state.accounts.find(({ _id }) => _id === state.selectedAccountId);
  assert.equal(getPropertyImageLimit(selected), 10);
  assert.deepEqual(state.scopedData, {});
});

test("all entitlement error codes have Somali and English localized feedback", () => {
  const cases = [
    ["LISTING_LIMIT_REACHED", "free", 3],
    ["IMAGE_LIMIT_EXCEEDED", "free", 5],
    ["VIDEO_NOT_ENTITLED", "free", undefined],
    ["VIDEO_PLAN_REQUIRED", "free", undefined],
    ["FEATURED_CREDITS_UNAVAILABLE", "free", undefined],
    ["NO_FEATURED_CREDITS", "pro", undefined],
  ];
  for (const [code, planCode, limit] of cases) {
    const apiError = error(code, planCode, limit);
    const key = getApiErrorKey(apiError);
    assert.ok(key, `${code} should map to a localized key`);
    const localizedMessages = [];
    for (const language of ["so", "en"]) {
      const message = getApiErrorMessage(apiError, makeT(language), "fallback");
      assert.notEqual(message, "fallback", `${code} should be localized in ${language}`);
      assert.ok(!message.includes("{"), `${code} interpolation should resolve in ${language}`);
      localizedMessages.push(message);
    }
    assert.notEqual(localizedMessages[0], localizedMessages[1], `${code} should differ by language`);
  }
  assert.match(getApiErrorMessage(error("IMAGE_LIMIT_EXCEEDED", "free", 5), makeT("en"), "fallback"), /Upgrade to Pro or Agency/);
  assert.match(getApiErrorMessage(error("LISTING_LIMIT_REACHED", "pro", 20), makeT("en"), "fallback"), /Upgrade to Agency/);
  assert.doesNotMatch(getApiErrorMessage(error("LISTING_LIMIT_REACHED", "agency", 100), makeT("en"), "fallback"), /Upgrade/);
  assert.equal(getApiErrorMessage(error("IMAGE_LIMIT_EXCEEDED", "free"), makeT("en"), "fallback"), "You have reached your current plan's image limit.");
});

test("existing Agency and subscription error mappings remain compatible", () => {
  assert.equal(getApiErrorKey(error("AGENCY_PLAN_REQUIRED", "free")), "errors.agencyPlanRequired");
  assert.equal(getApiErrorKey(error("AGENCY_SEAT_LIMIT", "agency")), "errors.agencySeatLimit");
  assert.equal(getApiErrorKey(error("NO_ACTIVE_PAID_PERIOD", "free")), "errors.subscriptionNoActivePaidPeriod");
  assert.ok(translations.so.errors.agencyPlanRequired);
  assert.ok(translations.en.errors.agencyPlanRequired);
});

test("Free video control is disabled with localized explanation and subscription navigation", () => {
  const source = readFileSync(`${sourceRoot}/pages/AgentDashboard.jsx`, "utf8");
  assert.match(source, /disabled=\{uploading \|\| !videoEnabled\}/);
  assert.match(source, /errors\.videoPlanRequired/);
  assert.match(source, /changeTab\("subscription"\)/);
  assert.ok(translations.so.agentSubscription.viewPlans);
  assert.ok(translations.en.agentSubscription.viewPlans);
});

test("Free featured-credit restriction points to upgrade while exhausted credits do not promise an upgrade", () => {
  const unavailable = getApiErrorMessage(error("FEATURED_CREDITS_UNAVAILABLE", "free"), makeT("en"), "fallback");
  const exhausted = getApiErrorMessage(error("NO_FEATURED_CREDITS", "pro"), makeT("en"), "fallback");
  assert.match(unavailable, /Upgrade to Pro or Agency/);
  assert.doesNotMatch(exhausted, /Upgrade/);
});
