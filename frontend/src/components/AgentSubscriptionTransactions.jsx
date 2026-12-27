import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { fetchSubscriptionPayments } from "../api/subscriptions.js";
import { useLanguage } from "../context/useLanguage.js";
import { getApiErrorMessage } from "../utils/localizedError.js";
import { createMockPaymentAttemptController } from "../utils/mockPaymentFlow.js";
import {
  formatPaymentProviderLabel,
  formatSubscriptionAmountCents,
} from "../utils/moneyDisplay.js";

const PAGE_SIZE = 10;

function paymentOutcomeLabel(outcome, t) {
  const labels = {
    success: "subscriptionPayments.success",
    failed: "subscriptionPayments.failed",
    cancelled: "subscriptionPayments.cancelled",
  };
  return t(labels[outcome] || "subscriptionPayments.unknownOutcome");
}

function paymentActionLabel(action, t) {
  const labels = {
    purchase: "adminSubscriptions.purchase",
    upgrade: "adminSubscriptions.upgrade",
    renewal: "adminSubscriptions.renewal",
    scheduled_downgrade: "adminSubscriptions.scheduledDowngrade",
  };
  return labels[action] ? t(labels[action]) : "—";
}

function safeDate(value, language) {
  const date = new Date(value);
  if (!value || !Number.isFinite(date.getTime())) return "—";
  return new Intl.DateTimeFormat(language === "en" ? "en-US" : "so-SO", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function planName(code, t) {
  const keys = {
    free: "agentSubscription.planFree",
    pro: "agentSubscription.planPro",
    agency: "agentSubscription.planAgency",
  };
  return keys[code] ? t(keys[code]) : "—";
}

function DetailRow({ label, value }) {
  return (
    <div className="rounded-xl bg-slate-50 p-3">
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="mt-1 break-words text-sm font-semibold text-brand-navy">{value}</dd>
    </div>
  );
}

export function AgentSubscriptionPaymentHistory({ accountId, revision, reloadToken = 0 }) {
  const { language, t } = useLanguage();
  const [page, setPage] = useState(1);
  const [retryToken, setRetryToken] = useState(0);
  const [selectedPayment, setSelectedPayment] = useState(null);
  const [state, setState] = useState({ status: "idle" });
  const contextRef = useRef({ accountId, revision, page, reloadToken, retryToken });
  const previousAccountRef = useRef({ accountId, revision });
  const generationRef = useRef(0);

  useLayoutEffect(() => {
    if (previousAccountRef.current.accountId !== accountId || previousAccountRef.current.revision !== revision) {
      previousAccountRef.current = { accountId, revision };
      setPage(1);
      setSelectedPayment(null);
    }
    contextRef.current = { accountId, revision, page, reloadToken, retryToken };
  }, [accountId, revision, page, reloadToken, retryToken]);

  useEffect(() => {
    let active = true;
    const generation = ++generationRef.current;
    const snapshot = { accountId, revision, page, reloadToken, retryToken };
    const isCurrent = () => {
      const current = contextRef.current;
      return active && generationRef.current === generation &&
        current.accountId === accountId && current.revision === revision &&
        current.page === page && current.reloadToken === reloadToken && current.retryToken === retryToken;
    };
    fetchSubscriptionPayments(accountId, { page, limit: PAGE_SIZE }).then(
      (data) => {
        if (isCurrent()) {
          if (!data || Array.isArray(data) || !Array.isArray(data.payments)) {
            setState({ status: "error", error: new TypeError("Payment history response has an invalid format."), ...snapshot });
          } else {
            setState({ status: "ready", data, ...snapshot });
          }
        }
      },
      (error) => {
        if (isCurrent()) setState({ status: "error", error, ...snapshot });
      },
    );
    return () => {
      active = false;
      if (generationRef.current === generation) generationRef.current += 1;
    };
  }, [accountId, revision, page, reloadToken, retryToken]);

  const current = state.accountId === accountId && state.revision === revision &&
    state.page === page && state.reloadToken === reloadToken && state.retryToken === retryToken;
  const visible = current ? state : { status: "loading" };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-labelledby="subscription-payment-history-title">
      <h3 id="subscription-payment-history-title" className="text-base font-bold text-brand-navy">
        {t("subscriptionPayments.historyTitle")}
      </h3>
      {visible.status === "loading" && (
        <p role="status" className="mt-3 text-sm text-slate-600">
          <span className="mr-2 inline-block h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-brand-gold align-[-3px]" />
          {t("subscriptionPayments.loading")}
        </p>
      )}
      {visible.status === "error" && (
        <div className="mt-3 space-y-3">
          <p role="alert" className="text-sm text-red-700">
            {getApiErrorMessage(visible.error, t, t("subscriptionPayments.loadError"))}
          </p>
          <button type="button" onClick={() => setRetryToken((value) => value + 1)} className="rounded-lg border px-3 py-2 text-sm font-semibold">
            {t("subscriptionPayments.retry")}
          </button>
        </div>
      )}
      {visible.status === "ready" && (
        <>
          {!visible.data.payments?.length ? (
            <p role="status" className="mt-3 text-sm text-slate-600">{t("subscriptionPayments.empty")}</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[46rem] text-left text-sm">
                <thead className="border-b text-xs uppercase text-slate-500">
                  <tr>
                    <th className="p-2">{t("subscriptionPayments.reference")}</th>
                    <th className="p-2">{t("subscriptionPayments.plan")}</th>
                    <th className="p-2">{t("subscriptionPayments.amount")}</th>
                    <th className="p-2">{t("subscriptionPayments.method")}</th>
                    <th className="p-2">{t("subscriptionPayments.status")}</th>
                    <th className="p-2">{t("subscriptionPayments.date")}</th>
                    <th className="p-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visible.data.payments.map((payment) => (
                    <tr key={payment._id}>
                      <td className="p-2 font-mono text-xs">{payment._id || "—"}</td>
                      <td className="p-2">{planName(payment.targetPlanCode || payment.sourcePlanCode, t)}</td>
                      <td className="p-2">{formatSubscriptionAmountCents(payment.amountCents, payment.currency, language)}</td>
                      <td className="p-2">{formatPaymentProviderLabel(payment.provider)}</td>
                      <td className="p-2">{paymentOutcomeLabel(payment.outcome, t)}</td>
                      <td className="p-2">{safeDate(payment.createdAt, language)}</td>
                      <td className="p-2 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedPayment(payment)}
                          className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-brand-navy hover:bg-slate-50"
                        >
                          {t("subscriptionPayments.details")}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
            <span className="text-slate-600">
              {t("subscriptionPayments.page")} {visible.data.pagination?.page || page} / {Math.max(visible.data.pagination?.totalPages || 0, 1)}
            </span>
            <div className="flex gap-2">
              <button type="button" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))} className="rounded-lg border px-3 py-2 disabled:opacity-40">
                {t("subscriptionPayments.previous")}
              </button>
              <button type="button" disabled={page >= (visible.data.pagination?.totalPages || 0)} onClick={() => setPage((value) => value + 1)} className="rounded-lg border px-3 py-2 disabled:opacity-40">
                {t("subscriptionPayments.next")}
              </button>
            </div>
          </div>
        </>
      )}

      {selectedPayment && current && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedPayment(null); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="subscription-payment-detail-title" className="w-full max-w-xl rounded-2xl bg-white p-5 shadow-xl sm:p-6">
            <header className="flex items-center justify-between gap-3">
              <h4 id="subscription-payment-detail-title" className="text-lg font-bold text-brand-navy">
                {t("subscriptionPayments.detailTitle")}
              </h4>
              <button type="button" onClick={() => setSelectedPayment(null)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-brand-navy hover:bg-slate-50">
                {t("subscriptionPayments.close")}
              </button>
            </header>
            <dl className="mt-4 grid gap-3 sm:grid-cols-2">
              <DetailRow label={t("subscriptionPayments.paymentId")} value={<span className="font-mono text-xs">{selectedPayment._id || "—"}</span>} />
              <DetailRow label={t("subscriptionPayments.action")} value={paymentActionLabel(selectedPayment.action, t)} />
              <DetailRow label={t("subscriptionPayments.amount")} value={formatSubscriptionAmountCents(selectedPayment.amountCents, selectedPayment.currency, language)} />
              <DetailRow label={t("subscriptionPayments.status")} value={paymentOutcomeLabel(selectedPayment.outcome, t)} />
              <DetailRow label={t("subscriptionPayments.method")} value={formatPaymentProviderLabel(selectedPayment.provider)} />
              <DetailRow label={t("subscriptionPayments.mode")} value={selectedPayment.mode || t("subscriptionPayments.modeDemo")} />
              <DetailRow label={t("subscriptionPayments.sourcePlan")} value={planName(selectedPayment.sourcePlanCode, t)} />
              <DetailRow label={t("subscriptionPayments.targetPlan")} value={planName(selectedPayment.targetPlanCode, t)} />
              {selectedPayment.periodStartAt && (
                <DetailRow label={t("subscriptionPayments.periodStart")} value={safeDate(selectedPayment.periodStartAt, language)} />
              )}
              {selectedPayment.periodEndAt && (
                <DetailRow label={t("subscriptionPayments.periodEnd")} value={safeDate(selectedPayment.periodEndAt, language)} />
              )}
              <DetailRow label={t("subscriptionPayments.date")} value={safeDate(selectedPayment.createdAt, language)} />
            </dl>
          </section>
        </div>
      )}
    </section>
  );
}

export default function AgentSubscriptionPaymentFlow({
  accountId,
  revision,
  plans,
  currency,
  enabled,
  currentPlanCode = null,
  onPaymentSucceeded,
  onPaymentRecorded,
}) {
  const { language, t } = useLanguage();
  const [targetPlanCode, setTargetPlanCode] = useState("");
  const [provider, setProvider] = useState("");
  const [outcome, setOutcome] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const attemptController = useMemo(() => createMockPaymentAttemptController(), []);
  const generationRef = useRef(0);
  const currentRef = useRef({ accountId, revision });

  useLayoutEffect(() => {
    if (currentRef.current.accountId !== accountId || currentRef.current.revision !== revision) {
      attemptController.reset();
      setTargetPlanCode("");
      setProvider("");
      setOutcome("");
      setFeedback(null);
      setSubmitting(false);
      generationRef.current += 1;
    }
    currentRef.current = { accountId, revision };
  }, [accountId, revision, attemptController]);

  const paidPlans = Array.isArray(plans) ? plans.filter((plan) => plan.code !== "free") : [];
  const ready = enabled === true && paidPlans.length > 0;
  const isPaidTierDowngrade = currentPlanCode === "agency" && targetPlanCode === "pro";

  const submit = async (event) => {
    event.preventDefault();
    if (!ready || !accountId || !targetPlanCode || !provider || !outcome || submitting) return;
    const generation = ++generationRef.current;
    const snapshot = { accountId, revision };
    setSubmitting(true);
    setFeedback(null);
    try {
      const result = await attemptController.submit({ accountId, provider, targetPlanCode, outcome });
      if (currentRef.current.accountId !== snapshot.accountId || currentRef.current.revision !== snapshot.revision || generationRef.current !== generation) return;
      if (result.status === "success") {
        setFeedback({ type: "success", payment: result.payment });
        onPaymentRecorded?.();
        try {
          const refresh = await onPaymentSucceeded?.(result.payment, snapshot);
          if (refresh && refresh.status !== "ready" && refresh.status !== "stale") {
            setFeedback({ type: "success-refresh-error", payment: result.payment, error: refresh.error });
          }
        } catch (error) {
          if (currentRef.current.accountId === snapshot.accountId && currentRef.current.revision === snapshot.revision && generationRef.current === generation) {
            setFeedback({ type: "success-refresh-error", payment: result.payment, error });
          }
        }
      } else if (result.status === "failed" || result.status === "cancelled") {
        setFeedback({ type: result.status, payment: result.payment });
        onPaymentRecorded?.();
      } else if (result.status === "error") {
        const status = result.error?.response?.status;
        const ambiguous = !status || status >= 500 || result.error?.code === "INVALID_PAYMENT_RESPONSE";
        setFeedback({ type: "error", error: result.error, ambiguous, idempotencyKey: result.idempotencyKey });
      }
    } finally {
      if (currentRef.current.accountId === accountId && currentRef.current.revision === revision && generationRef.current === generation) {
        setSubmitting(false);
      }
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-labelledby="subscription-payment-title">
      <h3 id="subscription-payment-title" className="text-base font-bold text-brand-navy">
        {t("subscriptionPayments.demoTitle")}
      </h3>
      <p className="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
        {t("subscriptionPayments.demoDisclosure")}
      </p>
      {!ready ? (
        <p role="status" className="mt-3 text-sm text-slate-600">{t("subscriptionPayments.demoDisabled")}</p>
      ) : (
        <form onSubmit={submit} className="mt-4 space-y-4">
          <label className="block text-sm font-semibold text-slate-700">
            {t("subscriptionPayments.selectPlan")}
            <select required value={targetPlanCode} onChange={(event) => setTargetPlanCode(event.target.value)} disabled={submitting} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5">
              <option value="">{t("subscriptionPayments.choosePlan")}</option>
              {paidPlans.map((plan) => (
                <option key={plan.code} value={plan.code}>
                  {planName(plan.code, t)} · {formatSubscriptionAmountCents(plan.monthlyPriceCents, currency, language)} / {t("subscriptionPayments.month")}
                </option>
              ))}
            </select>
          </label>
          {isPaidTierDowngrade && (
            <p role="status" className="rounded-lg bg-sky-50 p-3 text-sm text-sky-900">
              {t("subscriptionPayments.paidDowngradeNotice")}
            </p>
          )}
          <label className="block text-sm font-semibold text-slate-700">
            {t("subscriptionPayments.method")}
            <select required value={provider} onChange={(event) => setProvider(event.target.value)} disabled={submitting} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5">
              <option value="">{t("subscriptionPayments.chooseMethod")}</option>
              <option value="zaad">ZAAD · {t("subscriptionPayments.simulated")}</option>
              <option value="edahab">eDahab · {t("subscriptionPayments.simulated")}</option>
            </select>
          </label>
          <fieldset disabled={submitting} className="space-y-2">
            <legend className="text-sm font-semibold text-slate-700">{t("subscriptionPayments.selectOutcome")}</legend>
            {[["success", "subscriptionPayments.success"], ["failed", "subscriptionPayments.failed"], ["cancelled", "subscriptionPayments.cancelled"]].map(([value, key]) => (
              <label key={value} className="flex items-center gap-2 text-sm text-slate-700">
                <input type="radio" name="mock-payment-outcome" required value={value} checked={outcome === value} onChange={() => setOutcome(value)} />
                {t(key)}
              </label>
            ))}
          </fieldset>
          <button type="submit" disabled={!ready || submitting || !targetPlanCode || !provider || !outcome} className="rounded-lg bg-brand-navy px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-wait disabled:opacity-60">
            {t(submitting ? "subscriptionPayments.processing" : "subscriptionPayments.submitDemo")}
          </button>
        </form>
      )}
      {feedback?.type === "success" && (
        <p role="status" className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
          {t("subscriptionPayments.successConfirmed")} {feedback.payment?._id || ""}
        </p>
      )}
      {feedback?.type === "success-refresh-error" && (
        <div className="mt-3 space-y-2">
          <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{t("subscriptionPayments.successConfirmed")}</p>
          <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{t("subscriptionPayments.refreshFailed")} {getApiErrorMessage(feedback.error, t, t("subscriptionPayments.loadError"))}</p>
        </div>
      )}
      {feedback?.type === "failed" && (
        <p role="status" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">
          {t("subscriptionPayments.failedConfirmed")}
        </p>
      )}
      {feedback?.type === "cancelled" && (
        <p role="status" className="mt-3 rounded-lg bg-slate-100 p-3 text-sm text-slate-700">
          {t("subscriptionPayments.cancelledConfirmed")}
        </p>
      )}
      {feedback?.type === "error" && (
        <div role="alert" className="mt-3 space-y-2 rounded-lg bg-red-50 p-3 text-sm text-red-800">
          <p>{getApiErrorMessage(feedback.error, t, t("subscriptionPayments.processError"))}</p>
          {feedback.ambiguous && (
            <p className="text-xs text-amber-900 bg-amber-50 rounded p-2">
              {t("subscriptionPayments.ambiguousWarning")}
              {feedback.idempotencyKey && (
                <span className="mt-1 block font-mono">
                  {t("subscriptionPayments.pendingKeyLabel")} {feedback.idempotencyKey}
                </span>
              )}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
