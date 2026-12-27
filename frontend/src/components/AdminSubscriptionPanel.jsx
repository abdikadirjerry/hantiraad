import { useEffect, useRef, useState } from "react";

import {
  exportAdminSubscriptionPaymentsCsv,
  fetchAdminSubscriptionPayments,
  fetchAdminSubscriptions,
} from "../api/adminSubscriptions.js";
import { useAuth } from "../context/useAuth.js";
import { useLanguage } from "../context/useLanguage.js";
import { getApiErrorMessage } from "../utils/localizedError.js";
import {
  formatPaymentProviderLabel,
  formatSubscriptionAmountCents,
} from "../utils/moneyDisplay.js";

const PAGE_SIZE = 20;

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

function DetailRow({ label, value }) {
  return (
    <div className="rounded-xl bg-slate-50 p-3">
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="mt-1 break-words text-sm font-semibold text-slate-900">{value}</dd>
    </div>
  );
}

export default function AdminSubscriptionPanel() {
  const { user } = useAuth();
  const { language, t } = useLanguage();
  const [section, setSection] = useState("subscriptions");
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [planCode, setPlanCode] = useState("");
  const [status, setStatus] = useState("");
  const [accountType, setAccountType] = useState("");
  const [accountIdInput, setAccountIdInput] = useState("");
  const [accountId, setAccountId] = useState("");
  const [provider, setProvider] = useState("");
  const [outcome, setOutcome] = useState("");
  const [exportFrom, setExportFrom] = useState("");
  const [exportTo, setExportTo] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportFeedback, setExportFeedback] = useState(null);
  const [selectedRecord, setSelectedRecord] = useState(null);
  const [retryToken, setRetryToken] = useState(0);
  const [state, setState] = useState({ status: "idle" });
  const generationRef = useRef(0);

  // Debounce free-text search and accountId inputs before issuing API calls.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setAccountId(accountIdInput);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [accountIdInput]);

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

  const handleExportCsv = async () => {
    if (exporting) return;
    if (exportFrom && exportTo && exportFrom > exportTo) {
      setExportFeedback({ type: "error", textKey: "adminSubscriptions.exportDateInvalid" });
      return;
    }
    setExporting(true);
    setExportFeedback(null);
    try {
      const { blob, filename } = await exportAdminSubscriptionPaymentsCsv({
        accountId: accountIdInput.trim() || undefined,
        provider: provider || undefined,
        outcome: outcome || undefined,
        from: exportFrom || undefined,
        to: exportTo || undefined,
      });
      if (typeof URL?.createObjectURL === "function" && typeof document !== "undefined") {
        const objectUrl = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = objectUrl;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(objectUrl);
      }
      setExportFeedback({ type: "success", textKey: "adminSubscriptions.exportSuccess" });
    } catch (error) {
      setExportFeedback({ type: "api-error", error });
    } finally {
      setExporting(false);
    }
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
            <button key={value} type="button" role="tab" aria-selected={section === value} onClick={() => { setSection(value); setPage(1); setSelectedRecord(null); }} className={`rounded-lg px-3 py-2 text-sm font-semibold ${section === value ? "bg-slate-900 text-white" : "border bg-white text-slate-700"}`}>
              {t(key)}
            </button>
          ))}
        </div>
      </header>

      {section === "subscriptions" ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs font-semibold text-slate-600">{t("adminSubscriptions.search")}<input value={searchInput} maxLength={100} onChange={(event) => setSearchInput(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm" /></label>
          <label className="text-xs font-semibold text-slate-600">{t("adminSubscriptions.planFilter")}<select value={planCode} onChange={(event) => updateFilter(setPlanCode, event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"><option value="">{t("adminSubscriptions.all")}</option>{["free", "pro", "agency"].map((item) => <option key={item} value={item}>{translatedCode(item, "plan", t)}</option>)}</select></label>
          <label className="text-xs font-semibold text-slate-600">{t("adminSubscriptions.statusFilter")}<select value={status} onChange={(event) => updateFilter(setStatus, event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"><option value="">{t("adminSubscriptions.all")}</option>{["free", "active", "cancelled", "expired"].map((item) => <option key={item} value={item}>{translatedCode(item, "status", t)}</option>)}</select></label>
          <label className="text-xs font-semibold text-slate-600">{t("adminSubscriptions.accountTypeFilter")}<select value={accountType} onChange={(event) => updateFilter(setAccountType, event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"><option value="">{t("adminSubscriptions.all")}</option><option value="personal">{t("adminSubscriptions.personal")}</option><option value="agency">{t("adminSubscriptions.agency")}</option></select></label>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-xs font-semibold text-slate-600">{t("adminSubscriptions.accountId")}<input value={accountIdInput} maxLength={24} onChange={(event) => setAccountIdInput(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm" /></label>
            <label className="text-xs font-semibold text-slate-600">{t("adminSubscriptions.provider")}<select value={provider} onChange={(event) => updateFilter(setProvider, event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"><option value="">{t("adminSubscriptions.all")}</option><option value="zaad">ZAAD</option><option value="edahab">eDahab</option></select></label>
            <label className="text-xs font-semibold text-slate-600">{t("adminSubscriptions.outcome")}<select value={outcome} onChange={(event) => updateFilter(setOutcome, event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"><option value="">{t("adminSubscriptions.all")}</option><option value="success">{t("subscriptionPayments.success")}</option><option value="failed">{t("subscriptionPayments.failed")}</option><option value="cancelled">{t("subscriptionPayments.cancelled")}</option></select></label>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="text-sm font-bold text-slate-800">{t("adminSubscriptions.exportTitle")}</h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <label className="text-xs font-semibold text-slate-600">{t("adminSubscriptions.exportFrom")}<input type="date" value={exportFrom} onChange={(event) => setExportFrom(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm" /></label>
              <label className="text-xs font-semibold text-slate-600">{t("adminSubscriptions.exportTo")}<input type="date" value={exportTo} onChange={(event) => setExportTo(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm" /></label>
              <button type="button" disabled={exporting} onClick={handleExportCsv} className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60">
                {t(exporting ? "adminSubscriptions.exporting" : "adminSubscriptions.exportCsv")}
              </button>
            </div>
            {exportFeedback && (
              <p role={exportFeedback.type === "success" ? "status" : "alert"} className={`mt-3 rounded-lg p-2.5 text-xs font-medium ${exportFeedback.type === "success" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"}`}>
                {exportFeedback.type === "api-error"
                  ? getApiErrorMessage(exportFeedback.error, t, t("adminSubscriptions.exportError"))
                  : t(exportFeedback.textKey)}
              </p>
            )}
          </div>
        </div>
      )}

      {visibleState.status === "loading" && <p role="status" className="rounded-xl bg-white p-5 text-sm text-slate-600"><span className="mr-2 inline-block h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-slate-900 align-[-3px]" />{t("adminSubscriptions.loading")}</p>}
      {visibleState.status === "error" && <div className="rounded-xl border border-red-200 bg-white p-4"><p role="alert" className="text-sm text-red-700">{getApiErrorMessage(visibleState.error, t, t("adminSubscriptions.error"))}</p><button type="button" onClick={() => setRetryToken((value) => value + 1)} className="mt-3 rounded-lg border px-3 py-2 text-sm font-semibold">{t("adminSubscriptions.retry")}</button></div>}
      {visibleState.status === "ready" && !records.length && <p role="status" className="rounded-xl bg-white p-5 text-sm text-slate-600">{t("adminSubscriptions.empty")}</p>}
      {visibleState.status === "ready" && records.length > 0 && section === "subscriptions" && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[70rem] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-600"><tr><th className="p-3">{t("adminSubscriptions.account")}</th><th className="p-3">{t("adminSubscriptions.type")}</th><th className="p-3">{t("adminSubscriptions.effectivePlan")}</th><th className="p-3">{t("adminSubscriptions.reason")}</th><th className="p-3">{t("adminSubscriptions.status")}</th><th className="p-3">{t("adminSubscriptions.period")}</th><th className="p-3">{t("adminSubscriptions.grace")}</th><th className="p-3">{t("adminSubscriptions.scheduled")}</th><th className="p-3">{t("adminSubscriptions.usage")}</th><th className="p-3">{t("adminSubscriptions.hidden")}</th><th className="p-3" /></tr></thead>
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
                  <td className="p-3 text-right"><button type="button" onClick={() => setSelectedRecord({ kind: "subscription", item })} className="rounded-lg border px-2.5 py-1 text-xs font-semibold hover:bg-slate-50">{t("adminSubscriptions.details")}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {visibleState.status === "ready" && records.length > 0 && section === "payments" && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[62rem] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-600"><tr><th className="p-3">{t("adminSubscriptions.paymentReference")}</th><th className="p-3">{t("adminSubscriptions.account")}</th><th className="p-3">{t("adminSubscriptions.provider")}</th><th className="p-3">{t("adminSubscriptions.mode")}</th><th className="p-3">{t("adminSubscriptions.outcome")}</th><th className="p-3">{t("adminSubscriptions.amount")}</th><th className="p-3">{t("adminSubscriptions.date")}</th><th className="p-3" /></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {records.map((item) => (
                <tr key={item._id}>
                  <td className="p-3"><span className="font-mono text-xs">{item.mockReference || item._id}</span><span className="block text-xs text-slate-500">{translatedCode(item.action, "action", t)} · {translatedCode(item.targetPlanCode, "plan", t)}</span></td>
                  <td className="p-3"><span className="block">{item.account?.name || item.account?.owner?.name || item.account?.owner?.email || item.account?.type || "—"}</span><span className="font-mono text-[10px] text-slate-500">{String(item.accountId)}</span></td>
                  <td className="p-3">{formatPaymentProviderLabel(item.provider)}</td>
                  <td className="p-3">{item.mode}</td>
                  <td className="p-3">{t(`subscriptionPayments.${item.outcome}`)}</td>
                  <td className="p-3">{formatSubscriptionAmountCents(item.amountCents, item.currency, language)}</td>
                  <td className="p-3">{date(item.createdAt, language)}</td>
                  <td className="p-3 text-right"><button type="button" onClick={() => setSelectedRecord({ kind: "payment", item })} className="rounded-lg border px-2.5 py-1 text-xs font-semibold hover:bg-slate-50">{t("adminSubscriptions.details")}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {visibleState.status === "ready" && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-white px-4 py-3 text-sm">
          <span>{t("adminSubscriptions.page")} {visiblePagination?.page || page} / {Math.max(visiblePagination?.totalPages || 0, 1)} · {visiblePagination?.total || 0}</span>
          <div className="flex gap-2"><button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className="rounded-lg border px-3 py-2 disabled:opacity-40">{t("adminSubscriptions.previous")}</button><button type="button" disabled={page >= (visiblePagination?.totalPages || 0)} onClick={() => setPage((value) => value + 1)} className="rounded-lg border px-3 py-2 disabled:opacity-40">{t("adminSubscriptions.next")}</button></div>
        </div>
      )}

      {selectedRecord && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedRecord(null); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="admin-sub-detail-title" className="w-full max-w-2xl rounded-2xl bg-white p-5 shadow-xl sm:p-6">
            <header className="flex items-center justify-between gap-3">
              <h3 id="admin-sub-detail-title" className="text-lg font-bold text-slate-900">
                {t(selectedRecord.kind === "subscription" ? "adminSubscriptions.subscriptionDetailTitle" : "adminSubscriptions.paymentDetailTitle")}
              </h3>
              <button type="button" onClick={() => setSelectedRecord(null)} className="rounded-lg border px-3 py-1.5 text-xs font-semibold hover:bg-slate-50">
                {t("adminSubscriptions.close")}
              </button>
            </header>
            {selectedRecord.kind === "subscription" ? (
              <dl className="mt-4 grid gap-3 sm:grid-cols-2">
                <DetailRow label={t("adminSubscriptions.account")} value={selectedRecord.item.account?.name || "—"} />
                <DetailRow label={t("adminSubscriptions.accountId")} value={<span className="font-mono text-xs">{String(selectedRecord.item.accountId)}</span>} />
                <DetailRow label={t("adminSubscriptions.ownerName")} value={selectedRecord.item.account?.owner?.name || "—"} />
                <DetailRow label={t("adminSubscriptions.ownerEmail")} value={selectedRecord.item.account?.owner?.email || "—"} />
                <DetailRow label={t("adminSubscriptions.accountStatus")} value={selectedRecord.item.account?.status || "—"} />
                <DetailRow label={t("adminSubscriptions.effectivePlan")} value={translatedCode(selectedRecord.item.effectivePlan?.code, "plan", t)} />
                <DetailRow label={t("adminSubscriptions.status")} value={translatedCode(selectedRecord.item.status, "status", t)} />
                <DetailRow label={t("adminSubscriptions.reason")} value={translatedCode(selectedRecord.item.effectiveReason, "reason", t)} />
                <DetailRow label={t("adminSubscriptions.periodStart")} value={date(selectedRecord.item.periodStartAt, language)} />
                <DetailRow label={t("adminSubscriptions.periodEnd")} value={date(selectedRecord.item.periodEndAt, language)} />
                <DetailRow label={t("adminSubscriptions.grace")} value={date(selectedRecord.item.graceEndsAt, language)} />
                <DetailRow label={t("adminSubscriptions.cancelAtPeriodEnd")} value={t(selectedRecord.item.cancelAtPeriodEnd ? "adminSubscriptions.yes" : "adminSubscriptions.no")} />
                <DetailRow label={t("adminSubscriptions.scheduledPlan")} value={translatedCode(selectedRecord.item.scheduledPlanCode, "plan", t)} />
                <DetailRow label={t("adminSubscriptions.usage")} value={`${selectedRecord.item.usage?.activeListings ?? "—"} / ${selectedRecord.item.usage?.listingLimit ?? "—"}`} />
                <DetailRow label={t("adminSubscriptions.hidden")} value={selectedRecord.item.visibility?.hiddenByPlanLimit ?? 0} />
                <DetailRow label={t("adminSubscriptions.updatedAt")} value={date(selectedRecord.item.updatedAt, language)} />
              </dl>
            ) : (
              <dl className="mt-4 grid gap-3 sm:grid-cols-2">
                <DetailRow label={t("adminSubscriptions.paymentReference")} value={<span className="font-mono text-xs">{selectedRecord.item.mockReference || selectedRecord.item._id}</span>} />
                <DetailRow label={t("adminSubscriptions.accountId")} value={<span className="font-mono text-xs">{String(selectedRecord.item.accountId)}</span>} />
                <DetailRow label={t("adminSubscriptions.provider")} value={formatPaymentProviderLabel(selectedRecord.item.provider)} />
                <DetailRow label={t("adminSubscriptions.mode")} value={selectedRecord.item.mode || "—"} />
                <DetailRow label={t("adminSubscriptions.outcome")} value={t(`subscriptionPayments.${selectedRecord.item.outcome}`)} />
                <DetailRow label={t("adminSubscriptions.amount")} value={formatSubscriptionAmountCents(selectedRecord.item.amountCents, selectedRecord.item.currency, language)} />
                <DetailRow label={t("adminSubscriptions.sourcePlan")} value={translatedCode(selectedRecord.item.sourcePlanCode, "plan", t)} />
                <DetailRow label={t("adminSubscriptions.targetPlan")} value={translatedCode(selectedRecord.item.targetPlanCode, "plan", t)} />
                <DetailRow label={t("adminSubscriptions.periodStart")} value={date(selectedRecord.item.periodStartAt, language)} />
                <DetailRow label={t("adminSubscriptions.periodEnd")} value={date(selectedRecord.item.periodEndAt, language)} />
                <DetailRow label={t("adminSubscriptions.createdAt")} value={date(selectedRecord.item.createdAt, language)} />
              </dl>
            )}
          </section>
        </div>
      )}
    </section>
  );
}
