import { useEffect, useRef, useState } from "react";

import {
  fetchAdminVerificationRequests,
  reviewUserVerification,
} from "../api/verification.js";
import { useAuth } from "../context/useAuth.js";
import { useLanguage } from "../context/useLanguage.js";
import { getApiErrorMessage } from "../utils/localizedError.js";

const PAGE_SIZE = 20;

function formatDate(value, language) {
  const parsed = new Date(value);
  if (!value || !Number.isFinite(parsed.getTime())) return "—";
  return new Intl.DateTimeFormat(language === "en" ? "en-US" : "so-SO", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(parsed);
}

export default function AdminVerificationPanel() {
  const { user } = useAuth();
  const { language, t } = useLanguage();
  const [page, setPage] = useState(1);
  const [reloadToken, setReloadToken] = useState(0);
  const [state, setState] = useState({ status: "idle" });
  const [reasons, setReasons] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [removeTarget, setRemoveTarget] = useState(null);
  const generationRef = useRef(0);

  useEffect(() => {
    if (user?.role !== "admin") return undefined;
    let active = true;
    const generation = ++generationRef.current;
    fetchAdminVerificationRequests({ page, limit: PAGE_SIZE }).then(
      (data) => {
        if (active && generationRef.current === generation) {
          setState({ status: "ready", data, page, reloadToken });
        }
      },
      (error) => {
        if (active && generationRef.current === generation) {
          setState({ status: "error", error, page, reloadToken });
        }
      },
    );
    return () => {
      active = false;
      if (generationRef.current === generation) generationRef.current += 1;
    };
  }, [user?.role, page, reloadToken]);

  if (user?.role !== "admin") {
    return <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-800">{t("errors.forbidden")}</p>;
  }

  const submitDecision = async (reqItem, action) => {
    const userId = reqItem.userId?._id || reqItem.userId;
    if (!userId || busyId) return;
    setBusyId(reqItem._id);
    setFeedback(null);
    try {
      await reviewUserVerification(String(userId), {
        action,
        reason: reasons[reqItem._id] || "",
        requestId: reqItem._id,
        accountId: reqItem.accountId?._id || reqItem.accountId,
      });
      setReasons((prev) => {
        const next = { ...prev };
        delete next[reqItem._id];
        return next;
      });
      setFeedback({ type: "success" });
      setReloadToken((value) => value + 1);
    } catch (error) {
      setFeedback({ type: "error", error });
    } finally {
      setBusyId(null);
    }
  };

  const current = state.page === page && state.reloadToken === reloadToken;
  const visible = current ? state : { status: "loading" };
  const requests = visible.status === "ready" ? visible.data.requests || [] : [];
  const pagination = visible.status === "ready" ? visible.data.pagination : null;

  return (
    <section className="space-y-4" aria-labelledby="admin-verification-title">
      <header>
        <h2 id="admin-verification-title" className="text-xl font-bold text-slate-900">
          {t("verification.adminTitle")}
        </h2>
        <p className="mt-1 text-sm text-slate-600">{t("verification.adminDescription")}</p>
      </header>

      {feedback && (
        <p role={feedback.type === "error" ? "alert" : "status"} className={`rounded-xl p-3 text-sm ${feedback.type === "error" ? "bg-red-50 text-red-800" : "bg-emerald-50 text-emerald-800"}`}>
          {feedback.type === "error"
            ? getApiErrorMessage(feedback.error, t, t("verification.actionError"))
            : t("verification.actionSuccess")}
        </p>
      )}

      {visible.status === "loading" && (
        <p role="status" className="rounded-xl bg-white p-5 text-sm text-slate-600">
          <span className="mr-2 inline-block h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-slate-900 align-[-3px]" />
          {t("verification.loading")}
        </p>
      )}

      {visible.status === "error" && (
        <div className="rounded-xl border border-red-200 bg-white p-4">
          <p role="alert" className="text-sm text-red-700">
            {getApiErrorMessage(visible.error, t, t("verification.loadError"))}
          </p>
          <button type="button" onClick={() => setReloadToken((value) => value + 1)} className="mt-3 rounded-lg border px-3 py-2 text-sm font-semibold">
            {t("verification.retry")}
          </button>
        </div>
      )}

      {visible.status === "ready" && requests.length === 0 && (
        <p role="status" className="rounded-xl bg-white p-5 text-sm text-slate-600">
          {t("verification.empty")}
        </p>
      )}

      {visible.status === "ready" && requests.length > 0 && (
        <div className="space-y-3">
          {requests.map((item) => (
            <article key={item._id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-sm">
                <div>
                  <p className="text-xs text-slate-500">{t("verification.user")}</p>
                  <p className="font-semibold text-slate-900">{item.userId?.name || "—"}</p>
                  <p className="text-xs text-slate-500">{item.userId?.email || "—"}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">{t("verification.account")}</p>
                  <p className="font-semibold text-slate-900">{item.accountId?.name || item.accountId?.type || "—"}</p>
                  <p className="font-mono text-[10px] text-slate-500">{String(item.accountId?._id || item.accountId || "")}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">{t("verification.planAtRequest")}</p>
                  <p className="font-semibold uppercase text-slate-900">{item.planCodeAtRequest || "—"}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">{t("verification.requestedAt")}</p>
                  <p className="font-semibold text-slate-900">{formatDate(item.createdAt, language)}</p>
                </div>
              </div>

              <div className="mt-3 flex flex-col gap-3 border-t pt-3 sm:flex-row sm:items-end">
                <label className="flex-1 text-xs font-semibold text-slate-600">
                  {t("verification.reason")}
                  <input
                    type="text"
                    maxLength={1000}
                    placeholder={t("verification.reasonPlaceholder")}
                    value={reasons[item._id] || ""}
                    onChange={(event) => setReasons((prev) => ({ ...prev, [item._id]: event.target.value }))}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2 text-sm"
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busyId === item._id} onClick={() => submitDecision(item, "approved")} className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
                    {t("verification.approve")}
                  </button>
                  <button type="button" disabled={busyId === item._id} onClick={() => submitDecision(item, "rejected")} className="rounded-lg border border-red-300 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50">
                    {t("verification.reject")}
                  </button>
                  {item.userId?.isVerified && (
                    <button type="button" disabled={busyId === item._id} onClick={() => setRemoveTarget(item)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                      {t("verification.removeBadge")}
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {visible.status === "ready" && (
        <div className="flex items-center justify-between rounded-xl border bg-white px-4 py-3 text-sm">
          <span>{t("verification.page")} {pagination?.page || page} / {Math.max(pagination?.totalPages || 0, 1)} · {pagination?.total || 0}</span>
          <div className="flex gap-2">
            <button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className="rounded-lg border px-3 py-2 disabled:opacity-40">{t("verification.previous")}</button>
            <button type="button" disabled={page >= (pagination?.totalPages || 0)} onClick={() => setPage((value) => value + 1)} className="rounded-lg border px-3 py-2 disabled:opacity-40">{t("verification.next")}</button>
          </div>
        </div>
      )}

      {removeTarget && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setRemoveTarget(null); }}>
          <section role="alertdialog" aria-modal="true" aria-labelledby="remove-badge-title" className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <h3 id="remove-badge-title" className="text-lg font-bold text-slate-900">{t("verification.removeConfirmTitle")}</h3>
            <p className="mt-2 text-sm text-slate-600">{t("verification.removeConfirmBody")}</p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setRemoveTarget(null)} className="rounded-lg border px-3 py-2 text-sm font-semibold">{t("common.cancel")}</button>
              <button type="button" onClick={() => { const item = removeTarget; setRemoveTarget(null); submitDecision(item, "removed"); }} className="rounded-lg bg-red-700 px-3 py-2 text-sm font-semibold text-white">{t("verification.removeBadge")}</button>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
