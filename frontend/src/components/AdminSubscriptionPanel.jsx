import { useEffect, useRef, useState } from "react";

import {
  fetchAdminSubscriptionPayments,
  fetchAdminSubscriptions,
} from "../api/adminSubscriptions.js";
import { useAuth } from "../context/useAuth.js";
import { useLanguage } from "../context/useLanguage.js";
import { getApiErrorMessage } from "../utils/localizedError.js";

const PAGE_SIZE = 20;

function money(cents, currency, language) {
  if (!Number.isFinite(cents) || typeof currency !== "string") return "—";
  try {
    return new Intl.NumberFormat(language === "en" ? "en-US" : "so-SO", { style: "currency", currency }).format(cents / 100);
  } catch {
    return "—";
  }
}

function date(value, language) {
  const parsed = new Date(value);
  if (!value || !Number.isFinite(parsed.getTime())) return "—";
  return new Intl.DateTimeFormat(language === "en" ? "en-US" : "so-SO", { dateStyle: "medium", timeStyle: "short" }).format(parsed);
}

function translatedCode(code, group, t) {
  const keyByGroup = {
    plan: { free: "agentSubscription.planFree", pro: "agentSubscription.planPro", agency: "agentSubscription.planAgency" },
    status: { free: "agentSubscription.statusFree", active: "agentSubscription.statusActive", cancelled: "agentSubscription.statusCancelled", expired: "agentSubscription.statusExpired" },
    reason: { no_subscription: "agentSubscription.reasonNoSubscription", free: "agentSubscription.reasonFree", paid_period: "agentSubscription.reasonPaidPeriod", grace: "agentSubscription.reasonGrace", grace_expired: "agentSubscription.reasonGraceExpired", scheduled_paid_period: "agentSubscription.reasonScheduledPaidPeriod" },
    action: { purchase: "adminSubscriptions.purchase", upgrade: "adminSubscriptions.upgrade", renewal: "adminSubscriptions.renewal", scheduled_downgrade: "adminSubscriptions.scheduledDowngrade" },
  };
  const key = keyByGroup[group]?.[code];
  return key ? t(key) : code || "—";
}

export default function AdminSubscriptionPanel() {
  const { user } = useAuth();
  const { language, t } = useLanguage();
  const [section, setSection] = useState("subscriptions");
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [planCode, setPlanCode] = useState("");
  const [status, setStatus] = useState("");
  const [accountType, setAccountType] = useState("");
  const [accountId, setAccountId] = useState("");
  const [provider, setProvider] = useState("");
  const [outcome, setOutcome] = useState("");
  const [retryToken, setRetryToken] = useState(0);
  const [state, setState] = useState({ status: "idle" });
  const generationRef = useRef(0);

  useEffect(() => {
    if (user?.role !== "admin") {
      return undefined;
    }
    let active = true;
    const generation = ++generationRef.current;
    const params = section === "subscriptions"
      ? { page, limit: PAGE_SIZE, search, planCode: planCode || undefined, status: status || undefined, accountType: accountType || undefined }
      : { page, limit: PAGE_SIZE, accountId: accountId.trim() || undefined, provider: provider || undefined, outcome: outcome || undefined };
    const snapshot = { section, params };
    const request = section === "subscriptions"
      ? fetchAdminSubscriptions(params)
      : fetchAdminSubscriptionPayments(params);
    request.then(
      (data) => {
        if (active && generationRef.current === generation) setState({ status: "ready", data, ...snapshot });
      },
      (error) => {
        if (active && generationRef.current === generation) setState({ status: "error", error, ...snapshot });
      },
    );
    return () => {
      active = false;
      if (generationRef.current === generation) generationRef.current += 1;
    };
  }, [user?.role, section, page, search, planCode, status, accountType, accountId, provider, outcome, retryToken]);

  const updateFilter = (setter, value) => {
    setter(value);
    setPage(1);
  };

  if (user?.role !== "admin") {
    return <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-800">{t("errors.forbidden")}</p>;
  }

  const currentParams = section === "subscriptions"
    ? { page, limit: PAGE_SIZE, search, planCode: planCode || undefined, status: status || undefined, accountType: accountType || undefined }
    : { page, limit: PAGE_SIZE, accountId: accountId.trim() || undefined, provider: provider || undefined, outcome: outcome || undefined };
  const queryMatches = state.section === section && JSON.stringify(state.params) === JSON.stringify(currentParams);
  const visibleState = queryMatches ? state : { status: "loading" };
  const visiblePagination = visibleState.status === "ready" ? visibleState.data.pagination : null;
  const records = visibleState.status === "ready"
    ? section === "subscriptions" ? visibleState.data.subscriptions : visibleState.data.payments
    : [];

  return (
    <section className="space-y-4" aria-labelledby="admin-subscription-title">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="admin-subscription-title" className="text-xl font-bold text-slate-900">{t("adminSubscriptions.title")}</h2>
        <div role="tablist" aria-label={t("adminSubscriptions.title")} className="flex gap-2">
          {[["subscriptions", "adminSubscriptions.subscriptions"], ["payments", "adminSubscriptions.payments"]].map(([value, key]) => (
            <button key={value} type="button" role="tab" aria-selected={section === value} onClick={() => { setSection(value); setPage(1); }} className={`rounded-lg px-3 py-2 text-sm font-semibold ${section === value ? "bg-slate-900 text-white" : "border bg-white text-slate-700"}`}>
              {t(key)}
            </button>
          ))}
        </div>
      </header>

      {section === "subscriptions" ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs font-semibold text-slate-600">{t("adminSubscriptions.search")}<input value={search} maxLength={100} onChange={(event) => updateFilter(setSearch, event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm" /></label>
          <label className="text-xs font-semibold text-slate-600">{t("adminSubscriptions.planFilter")}<select value={planCode} onChange={(event) => updateFilter(setPlanCode, event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"><option value="">{t("adminSubscriptions.all")}</option>{["free", "pro", "agency"].map((item) => <option key={item} value={item}>{translatedCode(item, "plan", t)}</option>)}</select></label>
          <label className="text-xs font-semibold text-slate-600">{t("adminSubscriptions.statusFilter")}<select value={status} onChange={(event) => updateFilter(setStatus, event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"><option value="">{t("adminSubscriptions.all")}</option>{["free", "active", "cancelled", "expired"].map((item) => <option key={item} value={item}>{translatedCode(item, "status", t)}</option>)}</select></label>
          <label className="text-xs font-semibold text-slate-600">{t("adminSubscriptions.accountTypeFilter")}<select value={accountType} onChange={(event) => updateFilter(setAccountType, event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"><option value="">{t("adminSubscriptions.all")}</option><option value="personal">{t("adminSubscriptions.personal")}</option><option value="agency">{t("adminSubscriptions.agency")}</option></select></label>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-xs font-semibold text-slate-600">{t("adminSubscriptions.accountId")}<input value={accountId} maxLength={24} onChange={(event) => updateFilter(setAccountId, event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm" /></label>
          <label className="text-xs font-semibold text-slate-600">{t("adminSubscriptions.provider")}<select value={provider} onChange={(event) => updateFilter(setProvider, event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"><option value="">{t("adminSubscriptions.all")}</option><option value="zaad">ZAAD</option><option value="edahab">eDahab</option></select></label>
          <label className="text-xs font-semibold text-slate-600">{t("adminSubscriptions.outcome")}<select value={outcome} onChange={(event) => updateFilter(setOutcome, event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"><option value="">{t("adminSubscriptions.all")}</option><option value="success">{t("subscriptionPayments.success")}</option><option value="failed">{t("subscriptionPayments.failed")}</option><option value="cancelled">{t("subscriptionPayments.cancelled")}</option></select></label>
        </div>
      )}

      {visibleState.status === "loading" && <p role="status" className="rounded-xl bg-white p-5 text-sm text-slate-600">{t("adminSubscriptions.loading")}</p>}
      {visibleState.status === "error" && <div className="rounded-xl border border-red-200 bg-white p-4"><p role="alert" className="text-sm text-red-700">{getApiErrorMessage(visibleState.error, t, t("adminSubscriptions.error"))}</p><button type="button" onClick={() => setRetryToken((value) => value + 1)} className="mt-3 rounded-lg border px-3 py-2 text-sm font-semibold">{t("adminSubscriptions.retry")}</button></div>}
      {visibleState.status === "ready" && !records.length && <p role="status" className="rounded-xl bg-white p-5 text-sm text-slate-600">{t("adminSubscriptions.empty")}</p>}
      {visibleState.status === "ready" && records.length > 0 && section === "subscriptions" && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[68rem] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-600"><tr><th className="p-3">{t("adminSubscriptions.account")}</th><th className="p-3">{t("adminSubscriptions.type")}</th><th className="p-3">{t("adminSubscriptions.effectivePlan")}</th><th className="p-3">{t("adminSubscriptions.reason")}</th><th className="p-3">{t("adminSubscriptions.status")}</th><th className="p-3">{t("adminSubscriptions.period")}</th><th className="p-3">{t("adminSubscriptions.grace")}</th><th className="p-3">{t("adminSubscriptions.scheduled")}</th><th className="p-3">{t("adminSubscriptions.usage")}</th><th className="p-3">{t("adminSubscriptions.hidden")}</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {records.map((item) => (
                <tr key={item._id}>
                  <td className="p-3"><span className="block font-semibold">{item.account?.name || item.account?.owner?.name || item.account?.owner?.email || "—"}</span><span className="font-mono text-[10px] text-slate-500">{String(item.accountId)}</span></td>
                  <td className="p-3">{item.account?.type === "agency" ? t("adminSubscriptions.agency") : item.account?.type === "personal" ? t("adminSubscriptions.personal") : "—"}</td>
                  <td className="p-3">{translatedCode(item.effectivePlan?.code, "plan", t)}</td>
                  <td className="p-3">{translatedCode(item.effectiveReason, "reason", t)}</td>
                  <td className="p-3">{translatedCode(item.status, "status", t)}</td>
                  <td className="p-3">{date(item.periodStartAt, language)} – {date(item.periodEndAt, language)}</td>
                  <td className="p-3">{date(item.graceEndsAt, language)}</td>
                  <td className="p-3">{item.cancelAtPeriodEnd ? t("agentSubscription.cancellationScheduled") : translatedCode(item.scheduledPlanCode, "plan", t)}</td>
                  <td className="p-3">{item.usage?.activeListings ?? "—"} / {item.usage?.listingLimit ?? "—"}</td>
                  <td className="p-3">{item.visibility?.hiddenByPlanLimit ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {visibleState.status === "ready" && records.length > 0 && section === "payments" && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[58rem] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-600"><tr><th className="p-3">{t("adminSubscriptions.paymentReference")}</th><th className="p-3">{t("adminSubscriptions.account")}</th><th className="p-3">{t("adminSubscriptions.provider")}</th><th className="p-3">{t("adminSubscriptions.mode")}</th><th className="p-3">{t("adminSubscriptions.outcome")}</th><th className="p-3">{t("adminSubscriptions.amount")}</th><th className="p-3">{t("adminSubscriptions.date")}</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {records.map((item) => (
                <tr key={item._id}>
                  <td className="p-3"><span className="font-mono text-xs">{item.mockReference || item._id}</span><span className="block text-xs text-slate-500">{translatedCode(item.action, "action", t)} · {translatedCode(item.targetPlanCode, "plan", t)}</span></td>
                  <td className="p-3"><span className="block">{item.account?.name || item.account?.owner?.name || item.account?.owner?.email || item.account?.type || "—"}</span><span className="font-mono text-[10px] text-slate-500">{String(item.accountId)}</span></td>
                  <td className="p-3">{item.provider}</td>
                  <td className="p-3">{item.mode}</td>
                  <td className="p-3">{t(`subscriptionPayments.${item.outcome}`)}</td>
                  <td className="p-3">{money(item.amountCents, item.currency, language)}</td>
                  <td className="p-3">{date(item.createdAt, language)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {visibleState.status === "ready" && (
        <div className="flex items-center justify-between rounded-xl border bg-white px-4 py-3 text-sm">
          <span>{t("adminSubscriptions.page")} {visiblePagination?.page || page} / {Math.max(visiblePagination?.totalPages || 0, 1)} · {visiblePagination?.total || 0}</span>
          <div className="flex gap-2"><button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className="rounded-lg border px-3 py-2 disabled:opacity-40">{t("adminSubscriptions.previous")}</button><button type="button" disabled={page >= (visiblePagination?.totalPages || 0)} onClick={() => setPage((value) => value + 1)} className="rounded-lg border px-3 py-2 disabled:opacity-40">{t("adminSubscriptions.next")}</button></div>
        </div>
      )}
    </section>
  );
}
