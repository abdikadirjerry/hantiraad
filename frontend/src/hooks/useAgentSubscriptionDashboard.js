import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  cancelSubscription,
  fetchFeaturedCredits,
  fetchPlanCatalog,
  fetchSubscriptionOverview,
  scheduleFreeDowngrade,
} from "../api/subscriptions.js";

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isSubscriptionContextCurrent(snapshot, accountId, revision) {
  return Boolean(
    snapshot &&
      typeof snapshot.accountId === "string" &&
      snapshot.accountId === accountId &&
      snapshot.revision === revision,
  );
}

export function canRenderAgentSubscriptionPanel(userRole, account, selectedAccountId) {
  return Boolean(
    userRole === "agent" &&
      account?.status === "active" &&
      typeof account._id === "string" &&
      account._id === selectedAccountId,
  );
}

export async function loadAgentSubscriptionDashboard(
  accountId,
  { isCurrent = () => true } = {},
) {
  if (typeof accountId !== "string" || !accountId.trim()) {
    return { status: "idle" };
  }

  const [catalogResult, overviewResult, creditsResult] = await Promise.allSettled([
    fetchPlanCatalog(),
    fetchSubscriptionOverview(accountId),
    fetchFeaturedCredits(accountId),
  ]);

  if (!isCurrent()) return { status: "stale" };

  if (catalogResult.status === "rejected") {
    return { status: "error", resource: "plans", error: catalogResult.reason };
  }
  if (overviewResult.status === "rejected") {
    return { status: "error", resource: "overview", error: overviewResult.reason };
  }

  const catalog = catalogResult.value;
  const overview = overviewResult.value;
  if (!Array.isArray(catalog?.plans) || !isObject(overview?.plan) || !isObject(overview?.usage)) {
    return {
      status: "error",
      resource: !Array.isArray(catalog?.plans) ? "plans" : "overview",
      error: new TypeError("Subscription dashboard response has an invalid format."),
    };
  }

  const creditsAvailable =
    creditsResult.status === "fulfilled" && isObject(creditsResult.value);
  return {
    status: "ready",
    catalog,
    overview,
    credits: creditsAvailable ? creditsResult.value : null,
    creditsError: creditsAvailable
      ? null
      : creditsResult.status === "rejected"
        ? creditsResult.reason
        : new TypeError("Featured credit response has an invalid format."),
  };
}

export function getSubscriptionDashboardStateForContext(
  state,
  accountId,
  revision,
  enabled = true,
) {
  if (!enabled || typeof accountId !== "string" || !accountId.trim()) {
    return { status: "idle" };
  }
  if (
    state.accountId !== accountId ||
    state.revision !== revision ||
    state.enabled !== enabled
  ) {
    return { status: "loading", accountId, revision, enabled };
  }
  return state;
}

export function projectAgentSubscriptionPanelData(state) {
  if (state?.status !== "ready" && state?.status !== "refreshing") return null;
  const { catalog, overview, credits, creditsError } = state;
  return {
    account: overview.account,
    plan: overview.plan,
    effectiveReason: overview.effectiveReason,
    subscription: overview.subscription,
    usage: overview.usage,
    plans: catalog.plans,
    currency: catalog.currency,
    mockPaymentsEnabled: catalog.mockPaymentsEnabled === true,
    credits: {
      balance: credits?.balance ?? overview.usage.featuredCredits,
      granted: credits?.granted ?? null,
      consumed: credits?.consumed ?? null,
      periodStartAt: credits?.periodStartAt ?? null,
      periodEndAt: credits?.periodEndAt ?? null,
      error: creditsError,
    },
  };
}

export function getOwnerSubscriptionActions(account, overview) {
  const subscription = overview?.subscription;
  const owner = Boolean(
    account?.status === "active" &&
      account.role === "owner" &&
      typeof account._id === "string" &&
      account._id.trim(),
  );
  const paidPeriod = Boolean(
    overview?.effectiveReason === "paid_period" &&
      overview?.plan?.code !== "free" &&
      subscription?.periodEndAt,
  );
  const alreadyScheduled = Boolean(
    subscription?.cancelAtPeriodEnd || subscription?.scheduledPlanCode === "free",
  );
  return {
    owner,
    alreadyScheduled,
    canCancel: owner && paidPeriod && !alreadyScheduled,
    canScheduleFree: owner && paidPeriod && !alreadyScheduled,
  };
}

export function createOwnerSubscriptionActionRunner() {
  let running = false;

  return async function runOwnerSubscriptionAction({
    account,
    revision,
    action,
    confirmed = false,
    isCurrent = () => true,
    refresh,
  }) {
    if (!confirmed) return { status: "confirmation-required" };
    if (running) return { status: "duplicate" };
    if (
      account?.status !== "active" ||
      account.role !== "owner" ||
      typeof account._id !== "string" ||
      !account._id.trim()
    ) {
      return { status: "permission-denied" };
    }
    if (action !== "cancel" && action !== "downgrade-free") {
      return { status: "invalid-action" };
    }

    running = true;
    const snapshot = { accountId: account._id, revision };
    try {
      try {
        if (action === "cancel") await cancelSubscription(snapshot.accountId);
        else await scheduleFreeDowngrade(snapshot.accountId);
      } catch (error) {
        return isCurrent(snapshot) ? { status: "mutation-error", error } : { status: "stale" };
      }

      if (!isCurrent(snapshot)) return { status: "stale-success" };

      let refreshResult;
      try {
        refreshResult = await refresh?.(snapshot);
      } catch (error) {
        return isCurrent(snapshot)
          ? { status: "success-refresh-error", error }
          : { status: "stale-success" };
      }

      if (!isCurrent(snapshot) || refreshResult?.status === "stale") {
        return { status: "stale-success" };
      }
      if (refreshResult?.status !== "ready") {
        return {
          status: "success-refresh-error",
          error: refreshResult?.error || new Error("Subscription data could not be refreshed."),
        };
      }
      return { status: "success" };
    } finally {
      running = false;
    }
  };
}

export function useAgentSubscriptionDashboard({
  accountId,
  revision,
  enabled = true,
}) {
  const [state, setState] = useState({ status: "idle" });
  const contextRef = useRef({ accountId, revision, enabled });
  const requestGenerationRef = useRef(0);

  useLayoutEffect(() => {
    contextRef.current = { accountId, revision, enabled };
  }, [accountId, revision, enabled]);

  useEffect(() => {
    if (!enabled || typeof accountId !== "string" || !accountId.trim()) {
      return undefined;
    }

    let active = true;
    const generation = ++requestGenerationRef.current;
    const snapshot = { accountId, revision, enabled };
    const isCurrent = () =>
      active &&
      requestGenerationRef.current === generation &&
      isSubscriptionContextCurrent(contextRef.current, accountId, revision);

    loadAgentSubscriptionDashboard(accountId, {
      isCurrent,
    }).then((result) => {
      if (!isCurrent() || result.status === "stale") return;
      setState({ ...result, ...snapshot });
    });

    return () => {
      active = false;
      if (requestGenerationRef.current === generation) requestGenerationRef.current += 1;
    };
  }, [accountId, revision, enabled]);

  const refresh = useCallback(async (expectedContext) => {
    const current = contextRef.current;
    if (!current.enabled || typeof current.accountId !== "string" || !current.accountId.trim()) {
      return { status: "idle" };
    }
    if (
      expectedContext &&
      !isSubscriptionContextCurrent(expectedContext, current.accountId, current.revision)
    ) {
      return { status: "stale" };
    }

    const snapshot = {
      accountId: current.accountId,
      revision: current.revision,
      enabled: current.enabled,
    };
    const generation = ++requestGenerationRef.current;
    const isCurrent = () =>
      requestGenerationRef.current === generation &&
      isSubscriptionContextCurrent(contextRef.current, snapshot.accountId, snapshot.revision);

    setState((previous) => {
      if (
        previous.accountId === snapshot.accountId &&
        previous.revision === snapshot.revision &&
        (previous.status === "ready" || previous.status === "refreshing")
      ) {
        return { ...previous, status: "refreshing" };
      }
      return { status: "loading", ...snapshot };
    });

    const result = await loadAgentSubscriptionDashboard(snapshot.accountId, { isCurrent });
    if (!isCurrent() || result.status === "stale") return { status: "stale" };
    setState({ ...result, ...snapshot });
    return result;
  }, []);

  return {
    ...getSubscriptionDashboardStateForContext(
      state,
      accountId,
      revision,
      enabled,
    ),
    refresh,
  };
}
