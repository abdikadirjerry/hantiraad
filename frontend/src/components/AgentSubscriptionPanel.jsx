import { useLayoutEffect, useMemo, useRef, useState } from "react";

import { consumeFeaturedCredit, removeFeaturedStatus } from "../api/subscriptions.js";
import { requestVerificationBadge } from "../api/verification.js";
import { useAuth } from "../context/useAuth.js";
import { useLanguage } from "../context/useLanguage.js";
import { createIdempotencyKeyController } from "../utils/idempotencyKeyController.js";
import { getApiErrorMessage } from "../utils/localizedError.js";
import { formatSubscriptionAmountCents } from "../utils/moneyDisplay.js";
import AgentSubscriptionPaymentFlow, {
  AgentSubscriptionPaymentHistory,
} from "./AgentSubscriptionTransactions.jsx";
import {
  createOwnerSubscriptionActionRunner,
  getOwnerSubscriptionActions,
  isSubscriptionContextCurrent,
  projectAgentSubscriptionPanelData,
  useAgentSubscriptionDashboard,
} from "../hooks/useAgentSubscriptionDashboard.js";

const planTranslationKeys = {
  free: "agentSubscription.planFree",
  pro: "agentSubscription.planPro",
  agency: "agentSubscription.planAgency",
};

const statusTranslationKeys = {
  free: "agentSubscription.statusFree",
  active: "agentSubscription.statusActive",
  cancelled: "agentSubscription.statusCancelled",
  expired: "agentSubscription.statusExpired",
};

const reasonTranslationKeys = {
  no_subscription: "agentSubscription.reasonNoSubscription",
  free: "agentSubscription.reasonFree",
  paid_period: "agentSubscription.reasonPaidPeriod",
  grace: "agentSubscription.reasonGrace",
  grace_expired: "agentSubscription.reasonGraceExpired",
  scheduled_paid_period: "agentSubscription.reasonScheduledPaidPeriod",
};

const roleTranslationKeys = {
  owner: "agentSubscription.ownerRole",
  admin: "agentSubscription.adminRole",
  member: "agentSubscription.memberRole",
};

function translatedCode(value, keys, t) {
  return typeof value === "string" && keys[value]
    ? t(keys[value])
    : t("agentSubscription.unknownValue");
}

function formattedDate(value, language, t) {
  if (!value) return t("agentSubscription.notAvailable");
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return t("agentSubscription.notAvailable");
  const locale = language === "en" ? "en-US" : "so-SO";
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function formattedPrice(priceCents, currency, language, t) {
  const formatted = formatSubscriptionAmountCents(priceCents, currency, language);
  return formatted === "—" ? t("agentSubscription.notAvailable") : formatted;
}

function Detail({ label, value }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl bg-slate-50 p-3">
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="break-words text-sm font-semibold text-brand-navy">{value}</dd>
    </div>
  );
}

function LoadingState({ refreshing, t }) {
  return (
    <div role="status" className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
      <span className="mr-2 inline-block h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-brand-gold align-[-3px]" />
      {t(refreshing ? "agentSubscription.refreshing" : "agentSubscription.loading")}
    </div>
  );
}

export default function AgentSubscriptionPanel({
  accountId,
  account,
  revision,
  properties = [],
  onPropertiesChanged,
}) {
  const { user } = useAuth();
  const { language, t } = useLanguage();
  const activeAccount =
    account?.status === "active" && account?._id === accountId ? account : null;
  const scopedProperties = Array.isArray(properties) ? properties : [];
  const contextRef = useRef({
    accountId: activeAccount ? accountId : null,
    revision,
  });
  useLayoutEffect(() => {
    contextRef.current = { accountId: activeAccount ? accountId : null, revision };
  }, [activeAccount, accountId, revision]);
  const actionRunner = useMemo(() => createOwnerSubscriptionActionRunner(), []);
  const featuredKeys = useMemo(() => createIdempotencyKeyController(), []);
  const [confirmationAction, setConfirmationAction] = useState(null);
  const [pendingAction, setPendingAction] = useState(null);
  const [actionFeedback, setActionFeedback] = useState(null);
  const [paymentNotice, setPaymentNotice] = useState(null);
  const [featuredBusyId, setFeaturedBusyId] = useState(null);
  const [featuredFeedback, setFeaturedFeedback] = useState(null);
  const [verificationBusy, setVerificationBusy] = useState(false);
  const [verificationFeedback, setVerificationFeedback] = useState(null);
  const [paymentHistoryReload, setPaymentHistoryReload] = useState(0);
  useLayoutEffect(() => {
    featuredKeys.clearAll();
  }, [accountId, revision, featuredKeys]);
  const state = useAgentSubscriptionDashboard({
    accountId: activeAccount ? accountId : null,
    revision,
    enabled: Boolean(activeAccount),
  });
  const feedbackForCurrentContext =
    actionFeedback?.accountId === activeAccount?._id &&
    actionFeedback?.revision === revision
      ? actionFeedback
      : null;
  const pendingForCurrentContext =
    pendingAction?.accountId === activeAccount?._id &&
    pendingAction?.revision === revision;
  const paymentNoticeForCurrentContext =
    paymentNotice?.accountId === activeAccount?._id &&
    paymentNotice?.revision === revision
      ? paymentNotice
      : null;

  const renderActionFeedback = () => {
    if (!feedbackForCurrentContext) return null;
    if (feedbackForCurrentContext.type === "mutation-error") {
      return (
        <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">
          {getApiErrorMessage(feedbackForCurrentContext.error, t, t("agentSubscription.actionFailed"))}
        </p>
      );
    }
    if (feedbackForCurrentContext.type === "permission-denied") {
      return <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{t("agentSubscription.billingOwnerOnly")}</p>;
    }
    const successKey = feedbackForCurrentContext.action === "cancel"
      ? "agentSubscription.cancelSucceeded"
      : "agentSubscription.downgradeSucceeded";
    return (
      <div className="mt-3 space-y-2">
        <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
          {t(successKey)}
        </p>
        {feedbackForCurrentContext.type === "success-refresh-error" && (
          <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            {t("agentSubscription.actionRefreshFailed")} {getApiErrorMessage(
              feedbackForCurrentContext.error,
              t,
              t("agentSubscription.overviewLoadError"),
            )}
          </p>
        )}
      </div>
    );
  };

  const handleRefresh = async () => {
    const result = await state.refresh({
      accountId: activeAccount?._id,
      revision,
    });
    if (
      result.status === "ready" &&
      feedbackForCurrentContext?.type === "success-refresh-error"
    ) {
      setActionFeedback({
        ...feedbackForCurrentContext,
        type: "success",
        error: null,
      });
    }
    if (result.status === "ready" && paymentNoticeForCurrentContext?.type === "success-refresh-error") {
      setPaymentNotice({ ...paymentNoticeForCurrentContext, type: "success", error: null });
    }
  };

  const handleToggleFeatured = async (property) => {
    if (!activeAccount || !property?._id || featuredBusyId) return;
    const snapshot = { accountId: activeAccount._id, revision };
    const scope = `featured:${property._id}`;
    setFeaturedBusyId(property._id);
    setFeaturedFeedback(null);
    try {
      if (property.isFeatured) {
        await removeFeaturedStatus(snapshot.accountId, property._id);
        if (isSubscriptionContextCurrent(contextRef.current, snapshot.accountId, snapshot.revision)) {
          setFeaturedFeedback({ ...snapshot, type: "success", textKey: "subscriptionPayments.unfeaturedSuccess" });
        }
      } else {
        const idempotencyKey = featuredKeys.getKey(scope, { accountId: snapshot.accountId, propertyId: property._id });
        await consumeFeaturedCredit(snapshot.accountId, property._id, idempotencyKey);
        featuredKeys.settle(scope, null);
        if (isSubscriptionContextCurrent(contextRef.current, snapshot.accountId, snapshot.revision)) {
          setFeaturedFeedback({ ...snapshot, type: "success", textKey: "subscriptionPayments.featuredSuccess" });
        }
      }
      await state.refresh(snapshot);
      onPropertiesChanged?.();
    } catch (error) {
      if (!property.isFeatured) featuredKeys.settle(scope, error);
      if (isSubscriptionContextCurrent(contextRef.current, snapshot.accountId, snapshot.revision)) {
        setFeaturedFeedback({ ...snapshot, type: "error", error });
      }
    } finally {
      if (isSubscriptionContextCurrent(contextRef.current, snapshot.accountId, snapshot.revision)) {
        setFeaturedBusyId(null);
      }
    }
  };

  const handleRequestVerification = async () => {
    if (!activeAccount || verificationBusy) return;
    const snapshot = { accountId: activeAccount._id, revision };
    setVerificationBusy(true);
    setVerificationFeedback(null);
    try {
      await requestVerificationBadge(snapshot.accountId);
      if (isSubscriptionContextCurrent(contextRef.current, snapshot.accountId, snapshot.revision)) {
        setVerificationFeedback({ ...snapshot, type: "success" });
      }
    } catch (error) {
      if (isSubscriptionContextCurrent(contextRef.current, snapshot.accountId, snapshot.revision)) {
        setVerificationFeedback({ ...snapshot, type: "error", error });
      }
    } finally {
      if (isSubscriptionContextCurrent(contextRef.current, snapshot.accountId, snapshot.revision)) {
        setVerificationBusy(false);
      }
    }
  };

  const handlePaymentSucceeded = async (_payment, snapshot) => {
    setPaymentHistoryReload((value) => value + 1);
    const result = await state.refresh(snapshot);
    if (!isSubscriptionContextCurrent(contextRef.current, snapshot.accountId, snapshot.revision)) return result;
    if (result.status !== "ready") {
      setPaymentNotice({
        ...snapshot,
        type: "success-refresh-error",
        error: result.error || new Error("Subscription data could not be refreshed."),
      });
    } else {
      setPaymentNotice({ ...snapshot, type: "success", error: null });
    }
    return result;
  };

  const handleConfirmedAction = async () => {
    if (!confirmationAction || pendingForCurrentContext || !activeAccount) return;
    const action = confirmationAction;
    const token = Symbol(action);
    const snapshot = { accountId: activeAccount._id, revision };
    setConfirmationAction(null);
    setPendingAction({ ...snapshot, token, action });
    setActionFeedback(null);
    const result = await actionRunner({
      account: activeAccount,
      revision,
      action,
      confirmed: true,
      isCurrent: (expected) => isSubscriptionContextCurrent(
        contextRef.current,
        expected.accountId,
        expected.revision,
      ),
      refresh: state.refresh,
    });
    if (result.status !== "stale" && result.status !== "stale-success" &&
      isSubscriptionContextCurrent(contextRef.current, snapshot.accountId, snapshot.revision)) {
      if (result.status === "success") {
        setActionFeedback({ ...snapshot, type: "success", action });
      } else if (result.status === "success-refresh-error") {
        setActionFeedback({ ...snapshot, type: "success-refresh-error", action, error: result.error });
      } else if (result.status === "mutation-error") {
        setActionFeedback({ ...snapshot, type: "mutation-error", action, error: result.error });
      } else if (result.status === "permission-denied") {
        setActionFeedback({ ...snapshot, type: "permission-denied", action });
      }
    }
    setPendingAction((current) => current?.token === token ? null : current);
  };

  if (!activeAccount || state.status === "idle") {
    return (
      <section
        aria-labelledby="agent-subscription-title"
        className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900"
      >
        <h2 id="agent-subscription-title" className="text-lg font-bold">{t("agentSubscription.title")}</h2>
        <p className="mt-2">{t("agentSubscription.contextUnavailable")}</p>
      </section>
    );
  }

  if (state.status === "loading") {
    return (
      <section aria-labelledby="agent-subscription-title">
        <h2 id="agent-subscription-title" className="sr-only">{t("agentSubscription.title")}</h2>
        <LoadingState t={t} />
      </section>
    );
  }

  if (state.status === "error") {
    const fallbackKey = state.resource === "plans"
      ? "agentSubscription.plansLoadError"
      : "agentSubscription.overviewLoadError";
    return (
      <section aria-labelledby="agent-subscription-title" className="rounded-2xl border border-red-200 bg-white p-5">
        <h2 id="agent-subscription-title" className="text-lg font-bold text-brand-navy">{t("agentSubscription.title")}</h2>
        {renderActionFeedback()}
        {paymentNoticeForCurrentContext?.type === "success-refresh-error" && (
          <div className="mt-3 space-y-2">
            <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{t("subscriptionPayments.successConfirmed")}</p>
            <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{t("subscriptionPayments.refreshFailed")} {getApiErrorMessage(paymentNoticeForCurrentContext.error, t, t("agentSubscription.overviewLoadError"))}</p>
          </div>
        )}
        <div role="alert" className="mt-3 text-sm text-red-700">
          {getApiErrorMessage(state.error, t, t(fallbackKey))}
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          className="mt-4 rounded-lg bg-brand-navy px-4 py-2 text-sm font-semibold text-white hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-navy"
        >
          {t("agentSubscription.retry")}
        </button>
      </section>
    );
  }

  const data = projectAgentSubscriptionPanelData(state);
  if (!data) return null;
  const subscription = data.subscription;
  const billingActions = getOwnerSubscriptionActions(activeAccount, data);
  const accountName = activeAccount.name || t(
    activeAccount.type === "agency"
      ? "agentSubscription.agencyAccount"
      : "agentSubscription.personalAccount",
  );

  return (
    <section
      aria-labelledby="agent-subscription-title"
      aria-busy={state.status === "refreshing"}
      className="space-y-5"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="agent-subscription-title" className="text-xl font-bold text-brand-navy">
            {t("agentSubscription.title")}
          </h2>
          <p className="mt-1 text-sm text-slate-600">{t("agentSubscription.account")}: {accountName}</p>
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          disabled={state.status === "refreshing" || pendingForCurrentContext}
          className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-brand-navy hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-navy"
        >
          {t(state.status === "refreshing" ? "agentSubscription.refreshing" : "agentSubscription.refresh")}
        </button>
      </header>

      {state.status === "refreshing" && (
        <p role="status" className="text-sm text-slate-600">{t("agentSubscription.refreshing")}</p>
      )}

      {renderActionFeedback()}
      {paymentNoticeForCurrentContext?.type === "success" && (
        <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{t("subscriptionPayments.successConfirmed")}</p>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <h3 className="text-base font-bold text-brand-navy">{t("agentSubscription.account")}</h3>
        <dl className="mt-3 grid gap-3 sm:grid-cols-3">
          <Detail label={t("agentSubscription.accountName")} value={accountName} />
          <Detail
            label={t("agentSubscription.accountType")}
            value={t(activeAccount.type === "agency" ? "agentSubscription.agencyAccount" : "agentSubscription.personalAccount")}
          />
          <Detail
            label={t("agentSubscription.accountRole")}
            value={translatedCode(activeAccount.role, roleTranslationKeys, t)}
          />
        </dl>
      </section>

      {(billingActions.canCancel || billingActions.canScheduleFree || billingActions.alreadyScheduled ||
        (billingActions.owner && data.effectiveReason === "paid_period" && data.plan.code !== "free") ||
        (!billingActions.owner && data.effectiveReason === "paid_period" && data.plan.code !== "free")) && (
        <section aria-labelledby="agent-subscription-actions" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <h3 id="agent-subscription-actions" className="text-base font-bold text-brand-navy">{t("agentSubscription.billingActions")}</h3>
          {billingActions.owner && billingActions.alreadyScheduled && (
            <p role="status" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{t("agentSubscription.alreadyScheduled")}</p>
          )}
          {!billingActions.owner && data.effectiveReason === "paid_period" && data.plan.code !== "free" && (
            <p className="mt-3 text-sm text-slate-600">{t("agentSubscription.billingOwnerOnly")}</p>
          )}
          {billingActions.canCancel && (
            <div className="mt-3 flex flex-wrap gap-3">
              <button
                type="button"
                disabled={pendingForCurrentContext}
                onClick={() => setConfirmationAction("cancel")}
                className="rounded-lg border border-red-300 px-4 py-2 text-sm font-semibold text-red-800 hover:bg-red-50 disabled:cursor-wait disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
              >
                {pendingForCurrentContext && pendingAction?.action === "cancel"
                  ? t("agentSubscription.actionPending")
                  : t("agentSubscription.cancelSubscription")}
              </button>
              <button
                type="button"
                disabled={pendingForCurrentContext}
                onClick={() => setConfirmationAction("downgrade-free")}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-brand-navy hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-navy"
              >
                {pendingForCurrentContext && pendingAction?.action === "downgrade-free"
                  ? t("agentSubscription.actionPending")
                  : t("agentSubscription.scheduleFreeDowngrade")}
              </button>
            </div>
          )}
        </section>
      )}

      {confirmationAction && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="agent-subscription-confirm-title"
            className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl sm:p-6"
          >
            <h3 id="agent-subscription-confirm-title" className="text-lg font-bold text-brand-navy">
              {t(confirmationAction === "cancel"
                ? "agentSubscription.confirmCancelTitle"
                : "agentSubscription.confirmDowngradeTitle")}
            </h3>
            <p className="mt-3 text-sm text-slate-600">{t("agentSubscription.confirmAtPeriodEnd")}</p>
            <div className="mt-5 flex flex-wrap justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmationAction(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-brand-navy hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-navy"
              >
                {t("agentSubscription.dismissConfirmation")}
              </button>
              <button
                type="button"
                onClick={handleConfirmedAction}
                disabled={pendingForCurrentContext}
                className="rounded-lg bg-brand-navy px-4 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:cursor-wait disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-navy"
              >
                {t("agentSubscription.confirmAction")}
              </button>
            </div>
          </section>
        </div>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <h3 className="text-base font-bold text-brand-navy">{t("agentSubscription.effectivePlan")}</h3>
        <dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Detail label={t("agentSubscription.effectivePlan")} value={translatedCode(data.plan.code, planTranslationKeys, t)} />
          <Detail label={t("agentSubscription.subscriptionStatus")} value={translatedCode(subscription?.status, statusTranslationKeys, t)} />
          <Detail label={t("agentSubscription.effectiveReason")} value={translatedCode(data.effectiveReason, reasonTranslationKeys, t)} />
          <Detail label={t("agentSubscription.periodStart")} value={formattedDate(subscription?.periodStartAt, language, t)} />
          <Detail label={t("agentSubscription.periodEnd")} value={formattedDate(subscription?.periodEndAt, language, t)} />
          <Detail label={t("agentSubscription.graceEnds")} value={formattedDate(subscription?.graceEndsAt, language, t)} />
          <Detail
            label={t("agentSubscription.cancellation")}
            value={subscription?.cancelAtPeriodEnd
              ? t("agentSubscription.cancellationScheduled")
              : t("agentSubscription.cancellationNotScheduled")}
          />
          <Detail
            label={t("agentSubscription.scheduledPlan")}
            value={subscription?.scheduledPlanCode
              ? translatedCode(subscription.scheduledPlanCode, planTranslationKeys, t)
              : t("agentSubscription.noScheduledPlan")}
          />
        </dl>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <h3 className="text-base font-bold text-brand-navy">{t("agentSubscription.usage")}</h3>
        <dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Detail
            label={t("agentSubscription.activeListings")}
            value={`${data.usage.activeListings ?? t("agentSubscription.notAvailable")} / ${data.usage.listingLimit ?? t("agentSubscription.notAvailable")}`}
          />
          <Detail
            label={t("agentSubscription.imagesPerProperty")}
            value={data.plan.imagesPerProperty ?? t("agentSubscription.notAvailable")}
          />
          <Detail
            label={t("agentSubscription.videoEntitlement")}
            value={typeof data.plan.videoEnabled === "boolean"
              ? t(data.plan.videoEnabled ? "agentSubscription.included" : "agentSubscription.notIncluded")
              : t("agentSubscription.notAvailable")}
          />
          <Detail
            label={t("agentSubscription.featuredCredits")}
            value={data.credits.balance ?? t("agentSubscription.notAvailable")}
          />
        </dl>
        {data.credits.error && (
          <p role="status" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            {getApiErrorMessage(data.credits.error, t, t("agentSubscription.creditsUnavailable"))}
          </p>
        )}
        <dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Detail label={t("agentSubscription.granted")} value={data.credits.granted ?? t("agentSubscription.notAvailable")} />
          <Detail label={t("agentSubscription.consumed")} value={data.credits.consumed ?? t("agentSubscription.notAvailable")} />
          <Detail label={t("agentSubscription.periodStart")} value={formattedDate(data.credits.periodStartAt, language, t)} />
          <Detail label={t("agentSubscription.periodEnd")} value={formattedDate(data.credits.periodEndAt, language, t)} />
        </dl>
        <div className="mt-4 border-t border-slate-100 pt-4">
          <h4 className="text-sm font-semibold text-brand-navy">
            {t("agentSubscription.propertyMediaUsage")}
          </h4>
          {scopedProperties.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">
              {t("agentSubscription.noPropertiesForMediaUsage")}
            </p>
          ) : (
            <ul className="mt-2 divide-y divide-slate-100">
              {scopedProperties.map((property) => (
                <li
                  key={property._id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                >
                  <span className="min-w-0 flex-1 truncate font-medium text-brand-navy">
                    {typeof property.title === "string" && property.title.trim()
                      ? property.title
                      : t("agentSubscription.untitledProperty")}
                  </span>
                  <span className="text-slate-600">
                    {Array.isArray(property.images) ? property.images.length : 0} {t("agentSubscription.imagesUsed")}
                    {" · "}
                    {property.video
                      ? t("agentSubscription.videoPresent")
                      : t("agentSubscription.videoMissing")}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {billingActions.owner && (
        <>
          <AgentSubscriptionPaymentFlow
            accountId={accountId}
            revision={revision}
            plans={data.plans}
            currency={data.currency}
            enabled={data.mockPaymentsEnabled}
            currentPlanCode={data.plan.code}
            onPaymentSucceeded={handlePaymentSucceeded}
            onPaymentRecorded={() => setPaymentHistoryReload((value) => value + 1)}
          />
          <AgentSubscriptionPaymentHistory
            accountId={accountId}
            revision={revision}
            reloadToken={paymentHistoryReload}
          />
        </>
      )}

      <section aria-labelledby="agent-featured-listings-title" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <h3 id="agent-featured-listings-title" className="text-base font-bold text-brand-navy">
          {t("subscriptionPayments.featuredTitle")}
        </h3>
        <p className="mt-1 text-sm text-slate-600">{t("subscriptionPayments.featuredHint")}</p>
        {featuredFeedback?.accountId === activeAccount._id && featuredFeedback?.revision === revision && (
          <p role={featuredFeedback.type === "error" ? "alert" : "status"} className={`mt-3 rounded-lg p-3 text-sm ${featuredFeedback.type === "error" ? "bg-red-50 text-red-800" : "bg-emerald-50 text-emerald-800"}`}>
            {featuredFeedback.type === "error"
              ? getApiErrorMessage(featuredFeedback.error, t, t("subscriptionPayments.featuredError"))
              : t(featuredFeedback.textKey)}
          </p>
        )}
        {scopedProperties.filter((property) => !property.archivedAt && property.status === "approved").length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">{t("agentSubscription.noPropertiesForMediaUsage")}</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100">
            {scopedProperties
              .filter((property) => !property.archivedAt && property.status === "approved")
              .map((property) => (
                <li key={property._id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <span className="min-w-0 flex-1 truncate font-medium text-brand-navy">
                    {property.title || t("agentSubscription.untitledProperty")}
                    {property.isFeatured && (
                      <span className="ml-2 rounded-full bg-brand-gold/20 px-2 py-0.5 text-xs font-semibold text-brand-navy">
                        {t("subscriptionPayments.featuredBadge")}
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    disabled={Boolean(featuredBusyId) || (!property.isFeatured && !(data.credits.balance > 0))}
                    onClick={() => handleToggleFeatured(property)}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-brand-navy hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {property.isFeatured
                      ? t("subscriptionPayments.unfeatureProperty")
                      : t("subscriptionPayments.featureProperty")}
                  </button>
                </li>
              ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="agent-verification-title" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="agent-verification-title" className="text-base font-bold text-brand-navy">
            {t("verification.title")}
          </h3>
          {user?.isVerified && (
            <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800">
              {t("verification.verifiedBadge")}
            </span>
          )}
        </div>
        <p className="mt-1 text-sm text-slate-600">{t("verification.description")}</p>
        {!billingActions.owner ? (
          <p className="mt-3 text-sm text-slate-500">{t("verification.ownerOnly")}</p>
        ) : !["pro", "agency"].includes(data.plan.code) ? (
          <p className="mt-3 text-sm text-amber-800">{t("verification.planRequired")}</p>
        ) : (
          <div className="mt-3 space-y-2">
            {!user?.isVerified && (
              <button
                type="button"
                disabled={verificationBusy}
                onClick={handleRequestVerification}
                className="rounded-lg bg-brand-navy px-4 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-60"
              >
                {t(verificationBusy ? "verification.requesting" : "verification.requestButton")}
              </button>
            )}
            {verificationFeedback?.accountId === activeAccount._id && verificationFeedback?.revision === revision && (
              <p role={verificationFeedback.type === "error" ? "alert" : "status"} className={`rounded-lg p-3 text-sm ${verificationFeedback.type === "error" ? "bg-red-50 text-red-800" : "bg-emerald-50 text-emerald-800"}`}>
                {verificationFeedback.type === "error"
                  ? getApiErrorMessage(verificationFeedback.error, t, t("verification.requestError"))
                  : t("verification.requestSent")}
              </p>
            )}
          </div>
        )}
      </section>

      <section aria-labelledby="agent-subscription-plans" className="space-y-3">
        <h3 id="agent-subscription-plans" className="text-base font-bold text-brand-navy">
          {t("agentSubscription.planComparison")}
        </h3>
        {data.plans.length === 0 ? (
          <p role="status" className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
            {t("agentSubscription.emptyCatalog")}
          </p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {data.plans.map((plan) => (
              <article
                key={plan.code}
                className={`rounded-2xl border bg-white p-4 shadow-sm ${plan.code === data.plan.code ? "border-brand-gold ring-1 ring-brand-gold" : "border-slate-200"}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h4 className="text-base font-bold text-brand-navy">
                    {translatedCode(plan.code, planTranslationKeys, t)}
                  </h4>
                  {plan.code === data.plan.code && (
                    <span className="rounded-full bg-brand-gold/15 px-2.5 py-1 text-xs font-semibold text-brand-navy">
                      {t("agentSubscription.effectivePlan")}
                    </span>
                  )}
                </div>
                <p className="mt-3 text-lg font-bold text-brand-navy">
                  {formattedPrice(plan.monthlyPriceCents, data.currency, language, t)}
                  <span className="ml-1 text-xs font-normal text-slate-500">/ {t("agentSubscription.monthlyPrice").toLowerCase()}</span>
                </p>
                <dl className="mt-4 grid grid-cols-2 gap-2 text-sm">
                  <Detail label={t("agentSubscription.listingLimit")} value={plan.activeListings ?? t("agentSubscription.notAvailable")} />
                  <Detail label={t("agentSubscription.imagesPerProperty")} value={plan.imagesPerProperty ?? t("agentSubscription.notAvailable")} />
                  <Detail
                    label={t("agentSubscription.videoEntitlement")}
                    value={typeof plan.videoEnabled === "boolean"
                      ? t(plan.videoEnabled ? "agentSubscription.included" : "agentSubscription.notIncluded")
                      : t("agentSubscription.notAvailable")}
                  />
                  <Detail label={t("agentSubscription.featuredCredits")} value={plan.featuredCredits ?? t("agentSubscription.notAvailable")} />
                  <Detail label={t("agentSubscription.seatLimit")} value={plan.accounts ?? t("agentSubscription.notAvailable")} />
                </dl>
              </article>
            ))}
          </div>
        )}
      </section>
    </section>
  );
}
