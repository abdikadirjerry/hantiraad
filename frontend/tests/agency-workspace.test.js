import { test } from "node:test";
import assert from "node:assert/strict";

import {
  agencyWorkspaceCapabilities,
  isAgencyWorkspaceContextCurrent,
} from "../src/utils/agencyWorkspace.js";

const agencyAccount = (role) => ({
  _id: "agency-1",
  type: "agency",
  status: "active",
  role,
});

test("Agency Owner can manage billing and membership in the selected active Agency", () => {
  assert.deepEqual(agencyWorkspaceCapabilities(agencyAccount("owner"), "agency-1"), {
    isAgency: true,
    isOwner: true,
    canViewSubscription: true,
    canManageBilling: true,
    canManageMembership: true,
  });
});

test("Agency Admin and Member can view subscription data but cannot manage billing or membership", () => {
  for (const role of ["admin", "member"]) {
    assert.deepEqual(agencyWorkspaceCapabilities(agencyAccount(role), "agency-1"), {
      isAgency: true,
      isOwner: false,
      canViewSubscription: true,
      canManageBilling: false,
      canManageMembership: false,
    });
  }
});

test("Global Admin and personal accounts are not Agency contexts", () => {
  assert.equal(agencyWorkspaceCapabilities(null, null).canViewSubscription, false);
  assert.equal(agencyWorkspaceCapabilities({ role: "admin" }, null).canManageBilling, false);
  assert.equal(agencyWorkspaceCapabilities({ _id: "personal-1", type: "personal", status: "active", role: "owner" }, "personal-1").isAgency, false);
});

test("Agency actions require both the captured account ID and revision to remain current", () => {
  const snapshot = { accountId: "agency-1", revision: 8 };
  assert.equal(isAgencyWorkspaceContextCurrent(snapshot, "agency-1", 8), true);
  assert.equal(isAgencyWorkspaceContextCurrent(snapshot, "agency-2", 8), false);
  assert.equal(isAgencyWorkspaceContextCurrent(snapshot, "agency-1", 9), false);
});
