export function agencyWorkspaceCapabilities(account, selectedAccountId) {
  const isAgency = Boolean(
    account?.type === "agency" &&
      account.status === "active" &&
      account._id === selectedAccountId,
  );
  const isOwner = isAgency && account.role === "owner";
  return {
    isAgency,
    isOwner,
    canViewSubscription: isAgency,
    canManageBilling: isOwner,
    canManageMembership: isOwner,
  };
}

export function isAgencyWorkspaceContextCurrent(current, accountId, revision) {
  return current?.accountId === accountId && current?.revision === revision;
}
