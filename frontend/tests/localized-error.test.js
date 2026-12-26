import { test } from "node:test";
import assert from "node:assert/strict";

import translations from "../src/translations/translations.js";
import {
  getApiErrorKey,
  getApiErrorMessage,
} from "../src/utils/localizedError.js";

const makeT = (language) => (key) =>
  key
    .split(".")
    .reduce((current, part) => current?.[part], translations[language]) ?? key;

const apiError = (code, message, extra = {}) => ({
  response: { data: { code, message, ...extra } },
});

test("maps stable backend codes to Somali and English messages", () => {
  const rateLimited = apiError("RATE_LIMITED", "Too many inquiries submitted.");
  assert.equal(getApiErrorMessage(rateLimited, makeT("so"), "FB"), makeT("so")("errors.rateLimited"));
  assert.equal(getApiErrorMessage(rateLimited, makeT("en"), "FB"), makeT("en")("errors.rateLimited"));
  assert.notEqual(makeT("so")("errors.rateLimited"), makeT("en")("errors.rateLimited"));

  const notFound = apiError("PROPERTY_NOT_FOUND", "Property not found.");
  assert.equal(getApiErrorKey(notFound), "errors.propertyNotFound");
  assert.equal(getApiErrorMessage(notFound, makeT("so"), "FB"), "Hantida lama helin.");
  assert.equal(getApiErrorMessage(notFound, makeT("en"), "FB"), "Property not found.");
});

test("maps subscription cancellation and active-period errors in Somali and English", () => {
  const noPaidPeriod = apiError("NO_ACTIVE_PAID_PERIOD", "There is no active paid period.");
  const cancellationScheduled = apiError("CANCELLATION_SCHEDULED", "Cancellation is already scheduled.");
  assert.equal(getApiErrorKey(noPaidPeriod), "errors.subscriptionNoActivePaidPeriod");
  assert.equal(getApiErrorKey(cancellationScheduled), "errors.subscriptionCancellationScheduled");
  assert.notEqual(
    getApiErrorMessage(noPaidPeriod, makeT("so"), "fallback"),
    getApiErrorMessage(noPaidPeriod, makeT("en"), "fallback"),
  );
  assert.notEqual(
    getApiErrorMessage(cancellationScheduled, makeT("so"), "fallback"),
    getApiErrorMessage(cancellationScheduled, makeT("en"), "fallback"),
  );
});

test("maps legacy English backend messages when no code is present", () => {
  const legacy = { response: { data: { message: "Invalid email or password." } } };
  assert.equal(getApiErrorKey(legacy), "errors.invalidCredentials");
  assert.match(getApiErrorMessage(legacy, makeT("so"), "FB"), /khalad/i);

  const phone = { response: { data: { message: "Please provide a valid phone number." } } };
  assert.equal(getApiErrorKey(phone), "errors.invalidPhone");
});

test("distinguishes pending vs rejected agent approval errors", () => {
  const pending = apiError("AGENT_APPROVAL_REQUIRED", "awaiting", {
    agentApprovalStatus: "pending",
  });
  const rejected = apiError("AGENT_APPROVAL_REQUIRED", "rejected", {
    agentApprovalStatus: "rejected",
  });
  assert.equal(getApiErrorKey(pending), "errors.agentApprovalPending");
  assert.equal(getApiErrorKey(rejected), "errors.agentApprovalRejected");
});

test("maps property availability lifecycle errors to Somali and English messages", () => {
  const pending = apiError(
    "PROPERTY_AVAILABILITY_APPROVAL_REQUIRED",
    "Only approved properties can have their availability changed.",
  );
  const invalidTransition = apiError(
    "PROPERTY_AVAILABILITY_TRANSITION_INVALID",
    "This availability transition is not allowed.",
  );
  const soldTerminal = apiError(
    "PROPERTY_AVAILABILITY_SOLD_TERMINAL",
    "Sold properties cannot be reopened by an agent.",
  );

  assert.equal(
    getApiErrorMessage(pending, makeT("en"), "fallback"),
    "Wait for admin approval before changing this property's availability.",
  );
  assert.match(getApiErrorMessage(invalidTransition, makeT("so"), "fallback"), /waafaqsana/);
  assert.equal(
    getApiErrorMessage(soldTerminal, makeT("en"), "fallback"),
    "An agent cannot reopen a sold property.",
  );
});

test("falls back safely for unknown errors and missing translations", () => {
  const unknown = apiError("SOMETHING_ELSE", "Database exploded at /srv/secret");
  assert.equal(getApiErrorMessage(unknown, makeT("en"), "FB-EN"), "FB-EN");

  const missingKeyT = (key) => key; // mimics LanguageContext missing-key behavior
  assert.equal(
    getApiErrorMessage(apiError("RATE_LIMITED", "x"), missingKeyT, "FB"),
    "FB",
  );

  const thrown = new Error("Customer authentication required.");
  thrown.code = "FAVORITE_AUTH_REQUIRED";
  assert.equal(getApiErrorKey(thrown), "errors.favoriteAuthRequired");
});
