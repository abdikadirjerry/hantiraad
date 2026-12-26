import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { fetchSubscriptionPayments } from "../api/subscriptions.js";
import { useLanguage } from "../context/useLanguage.js";
import { getApiErrorMessage } from "../utils/localizedError.js";
import { createMockPaymentAttemptController } from "../utils/mockPaymentFlow.js";

const PAGE_SIZE = 10;

function paymentOutcomeLabel(outcome, t) {
  const labels = {
    success: "subscriptionPayments.success",
    failed: "subscriptionPayments.failed",
    cancelled: "subscriptionPayments.cancelled",
  };
  return t(labels[outcome] || "subscriptionPayments.unknownOutcome");
}

function safeDate(value, language) {
  const date = new Date(value);
  if (!value || !Number.isFinite(date.getTime())) return "—";
  return new Intl.DateTimeFormat(language === "en" ? "en-US" : "so-SO", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function safeAmount(payment, language) {
  if (!Number.isFinite(payment.amountCents) || typeof payment.currency !== "string") return "—";
  try {
    return new Intl.NumberFormat(language === "en" ? "en-US" : "so-SO", {
      style: "currency",
      currency: payment.currency,
    }).format(payment.amountCents / 100);
  } catch {
    return "—";
  }
}

function planName(code, t) {
  const keys = { free: "agentSubscription.planFree", pro: "agentSubscription.planPro", agency: "agentSubscription.planAgency" };
  return keys[code] ? t(keys[code]) : "—";
}

export function AgentSubscriptionPaymentHistory({ accountId, revision, reloadToken = 0 }) {
  const { language, t } = useLanguage();
  const [page, setPage] = useState(1);
  const [retryToken, setRetryToken] = useState(0);
  const [state, setState] = useState({ status: "idle" });
  const contextRef = useRef({ accountId, revision, page, reloadToken, retryToken });
  const previousAccountRef = useRef({ accountId, revision });
  const generationRef = useRef(0);

  useLayoutEffect(() => {
    if (previousAccountRef.current.accountId !== accountId || previousAccountRef.current.revision !== revision) {
      previousAccountRef.current = { accountId, revision };
      setPage(1);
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
        <p role="status" className="mt-3 text-sm text-slate-600">{t("subscriptionPayments.loading")}</p>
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
              <table className="w-full min-w-[42rem] text-left text-sm">
                <thead className="border-b text-xs uppercase text-slate-500">
                  <tr>
                    <th className="p-2">{t("subscriptionPayments.reference")}</th>
                    <th className="p-2">{t("subscriptionPayments.plan")}</th>
                    <th className="p-2">{t("subscriptionPayments.amount")}</th>
                    <th className="p-2">{t("subscriptionPayments.method")}</th>
                    <th className="p-2">{t("subscriptionPayments.status")}</th>
                    <th className="p-2">{t("subscriptionPayments.date")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visible.data.payments.map((payment) => (
                    <tr key={payment._id}>
                      <td className="p-2 font-mono text-xs">{payment.mockReference || payment._id || "—"}</td>
                      <td className="p-2">{planName(payment.targetPlanCode || payment.sourcePlanCode, t)}</td>
                      <td className="p-2">{safeAmount(payment, language)}</td>
                      <td className="p-2">{payment.provider === "zaad" ? "ZAAD" : payment.provider === "edahab" ? "eDahab" : "—"}</td>
                      <td className="p-2">{paymentOutcomeLabel(payment.outcome, t)}</td>
                      <td className="p-2">{safeDate(payment.createdAt, language)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="mt-4 flex items-center justify-between gap-3 text-sm">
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
    </section>
  );
}

function formattedCatalogPrice(plan, currency, language, t) {
  if (!Number.isFinite(plan.monthlyPriceCents) || typeof currency !== "string") return t("agentSubscription.notAvailable");
  try {
    return new Intl.NumberFormat(language === "en" ? "en-US" : "so-SO", { style: "currency", currency }).format(plan.monthlyPriceCents / 100);
  } catch {
    return t("agentSubscription.notAvailable");
  }
}

export default function AgentSubscriptionPaymentFlow({
  accountId,
  revision,
  plans,
  currency,
  enabled,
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
        setFeedback({ type: "error", error: result.error });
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
                  {planName(plan.code, t)} · {formattedCatalogPrice(plan, currency, language, t)} / {t("subscriptionPayments.month")}
                </option>
              ))}
            </select>
          </label>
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
          {t("subscriptionPayments.successConfirmed")} {feedback.payment?.mockReference || feedback.payment?._id || ""}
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
        <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">
          {getApiErrorMessage(feedback.error, t, t("subscriptionPayments.processError"))}
        </p>
      )}
    </section>
  );
}
