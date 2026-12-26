const { getPlan } = require("../config/subscriptionPlans");

const idOf = (value) => value == null ? "" : String(value._id || value);
const stableCreatedOrder = (left, right) => {
  const time = new Date(left.createdAt || 0).getTime() - new Date(right.createdAt || 0).getTime();
  return time || idOf(left).localeCompare(idOf(right));
};

function buildSubscriptionBackfillReport({ users = [], accounts = [], memberships = [], properties = [], subscriptions = [], legacyTransactions = [], now = new Date() }) {
  const agents = users.filter((user) => user.role === "agent");
  const agentIds = new Set(agents.map(idOf));
  const personalByOwner = new Map();
  const agencyMembershipsByUser = new Map();
  const conflicts = [];
  for (const account of accounts.filter((item) => item.type === "personal")) {
    const ownerId = idOf(account.ownerUserId);
    if (personalByOwner.has(ownerId)) conflicts.push({ type: "duplicate_personal_accounts", userId: ownerId, accountIds: [idOf(personalByOwner.get(ownerId)), idOf(account)] });
    else personalByOwner.set(ownerId, account);
  }
  for (const membership of memberships.filter((item) => item.status === "active")) {
    const userId = idOf(membership.userId);
    agencyMembershipsByUser.set(userId, [...(agencyMembershipsByUser.get(userId) || []), membership]);
  }
  for (const [userId, activeMemberships] of agencyMembershipsByUser) {
    if (activeMemberships.length > 1) conflicts.push({ type: new Set(activeMemberships.map((item) => idOf(item.accountId))).size > 1 ? "multiple_active_agencies" : "duplicate_active_membership", userId, accountIds: activeMemberships.map((item) => idOf(item.accountId)) });
  }
  for (const account of accounts.filter((item) => item.type === "agency")) {
    const reserved = memberships.filter((item) => idOf(item.accountId) === idOf(account) && (item.status === "active" || (item.status === "invited" && item.expiresAt && new Date(item.expiresAt) > now))).length;
    if (reserved > 5) conflicts.push({ type: "agency_seat_overflow", accountId: idOf(account), reserved });
  }
  for (const property of properties) {
    const contactId = idOf(property.agent);
    if (property.accountId && agentIds.has(contactId)) {
      const account = accounts.find((item) => idOf(item) === idOf(property.accountId));
      if (account?.type === "personal" && idOf(account.ownerUserId) !== contactId) conflicts.push({ type: "personal_property_contact_mismatch", propertyId: idOf(property), accountId: idOf(account), contactId });
    }
  }

  const accountsToCreate = agents.filter((user) => !personalByOwner.has(idOf(user))).map((user) => ({ ownerUserId: idOf(user), type: "personal", initialPlan: "free" }));
  const accountByAgentId = new Map([...personalByOwner.entries()].map(([userId, account]) => [userId, idOf(account)]));
  for (const item of accountsToCreate) accountByAgentId.set(item.ownerUserId, `planned:${item.ownerUserId}`);
  const propertiesToLink = properties.filter((property) => !property.accountId && accountByAgentId.has(idOf(property.agent))).map((property) => ({ propertyId: idOf(property), ownerUserId: idOf(property.agent), accountId: accountByAgentId.get(idOf(property.agent)) }));

  const existingSubscriptionAccounts = new Set(subscriptions.map((item) => idOf(item.accountId)));
  const duplicateSubscriptions = subscriptions.reduce((counts, item) => counts.set(idOf(item.accountId), (counts.get(idOf(item.accountId)) || 0) + 1), new Map());
  for (const [accountId, count] of duplicateSubscriptions) if (count > 1) conflicts.push({ type: "duplicate_account_subscriptions", accountId, count });
  for (const property of properties.filter((item) => item.accountId)) {
    if (!accounts.some((account) => idOf(account) === idOf(property.accountId))) conflicts.push({ type: "property_account_missing", propertyId: idOf(property), accountId: idOf(property.accountId) });
  }
  for (const property of properties) if (!agentIds.has(idOf(property.agent))) conflicts.push({ type: "property_contact_missing_or_non_agent", propertyId: idOf(property), contactId: idOf(property.agent) });
  const subscriptionsToCreate = [
    ...accounts.filter((account) => account.type === "personal" && !existingSubscriptionAccounts.has(idOf(account))).map((account) => ({ accountId: idOf(account), initialPlan: "free" })),
    ...accountsToCreate.map((account) => ({ accountId: `planned:${account.ownerUserId}`, initialPlan: "free" })),
  ];

  const hiddenByAccount = new Map();
  const linkedProperties = properties.map((property) => {
    if (property.accountId) return { ...property, accountId: idOf(property.accountId) };
    const accountId = accountByAgentId.get(idOf(property.agent));
    return accountId ? { ...property, accountId } : null;
  }).filter(Boolean);
  const grouped = new Map();
  for (const property of linkedProperties) {
    if (property.availability !== "available" || !["pending", "approved"].includes(property.status)) continue;
    const key = idOf(property.accountId);
    grouped.set(key, [...(grouped.get(key) || []), property]);
  }
  for (const [accountId, rows] of grouped) {
    rows.sort(stableCreatedOrder);
    const plan = getPlan("free");
    hiddenByAccount.set(accountId, rows.slice(plan.activeListings).map((property) => idOf(property)));
  }

  const legacyByStatus = legacyTransactions.reduce((result, item) => {
    result[item.status] = (result[item.status] || 0) + 1;
    if (item.type === "subscription") result.legacySubscriptionType = (result.legacySubscriptionType || 0) + 1;
    return result;
  }, {});

  return {
    counts: {
      agents: agents.length,
      personalAccountsExisting: personalByOwner.size,
      personalAccountsToCreate: accountsToCreate.length,
      properties: properties.length,
      propertiesToLink: propertiesToLink.length,
      verifiedAgentsPreserved: agents.filter((user) => user.isVerified === true).length,
      legacyTransactions: legacyTransactions.length,
      legacyTransactionsByStatus: legacyByStatus,
    },
    accountsToCreate,
    subscriptionsToCreate,
    propertiesToLink,
    freeVisibilityShadow: Object.fromEntries(hiddenByAccount),
    conflicts,
    safeToApply: conflicts.length === 0,
  };
}

module.exports = { buildSubscriptionBackfillReport };
