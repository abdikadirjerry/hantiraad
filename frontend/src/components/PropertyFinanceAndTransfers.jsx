import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  acceptPropertyTransfer, archiveProperty, createPropertyAdjustment, createPropertyPayment,
  createPropertyRefund, initiatePropertyTransfer, listArchivedProperties,
  listPropertyPayments, listPropertyTransfers, relatedPropertyRecords, rejectPropertyTransfer,
} from "../api/propertyFinance.js";
import { useAuth } from "../context/useAuth.js";
import { useLanguage } from "../context/useLanguage.js";
import { getApiErrorMessage } from "../utils/localizedError.js";
import { formatUsdCents } from "../utils/agentDashboardData.js";
import { createIdempotencyKeyController } from "../utils/idempotencyKeyController.js";
import {
  isValidObjectIdString,
  isValidRentalPeriodString,
} from "../utils/moneyDisplay.js";
import {
  executeWithSingleFlightLock,
  loadPropertyFinanceData,
  runChildMutationAndRefresh,
} from "../utils/propertyFinanceHelpers.js";

const today = () => new Date().toISOString().slice(0, 10);
const EMPTY_FILTERS = {
  propertyId: "",
  transactionType: "",
  paymentMethod: "",
  fromDate: "",
  toDate: "",
};

const decimalToCents = (value) => {
  const match = /^(0|[1-9]\d*)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) throw new Error("invalidAmount");
  const result = BigInt(match[1]) * 100n + BigInt((match[2] || "").padEnd(2, "0") || "0");
  if (result <= 0n) throw new Error("invalidAmount");
  return result.toString();
};

const methodLabelKey = (method) =>
  `propertyFinance.method_${method === "Bank Account" ? "bank" : method === "Cash" ? "cash" : method}`;

export default function PropertyFinanceAndTransfers({
  accountId,
  revision,
  role,
  accounts = [],
  properties = [],
  onChanged,
}) {
  const { user } = useAuth();
  const { language, t } = useLanguage();
  const canManageFinance = role === "owner" || role === "admin";
  const canManageProperty = ["owner", "admin", "member"].includes(role);
  const canTransfer = role === "owner";

  const idempotency = useMemo(() => createIdempotencyKeyController(), []);
  const [payments, setPayments] = useState([]);
  const [paymentPagination, setPaymentPagination] = useState({ page: 1, totalPages: 1 });
  const [paymentPage, setPaymentPage] = useState(1);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [archives, setArchives] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [selectedPayment, setSelectedPayment] = useState(null);
  const [related, setRelated] = useState([]);
  const [relatedLoading, setRelatedLoading] = useState(false);
  const [relatedPage, setRelatedPage] = useState(1);
  const [relatedPagination, setRelatedPagination] = useState({ page: 1, totalPages: 1 });
  const [refundableBalanceCents, setRefundableBalanceCents] = useState(null);
  const [form, setForm] = useState({
    propertyId: "",
    amount: "",
    paymentMethod: "Cash",
    paymentDate: today(),
    rentalPeriod: "",
    reference: "",
    notes: "",
  });
  const [child, setChild] = useState({
    amount: "",
    date: today(),
    reason: "",
    paymentMethod: "Cash",
    reference: "",
    notes: "",
    negative: false,
  });
  const [transferForm, setTransferForm] = useState({ propertyId: "", targetAccountId: "" });
  const [archiveTarget, setArchiveTarget] = useState(null);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [refreshError, setRefreshError] = useState("");
  const [ambiguousWarning, setAmbiguousWarning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const [readyState, setReadyState] = useState({
    contextKey: "",
    payments: false,
    archives: false,
    transfers: false,
  });
  const contextKey = `${accountId || ""}:${revision ?? ""}`;
  const contextRef = useRef(contextKey);
  const submitLockRef = useRef(false);
  const tRef = useRef(t);

  useLayoutEffect(() => {
    tRef.current = t;
  }, [t]);

  useLayoutEffect(() => {
    if (contextRef.current !== contextKey) {
      idempotency.clearAll();
      setFilters(EMPTY_FILTERS);
      setPaymentPage(1);
      setArchiveTarget(null);
      setSelectedPayment(null);
      setRelated([]);
      setRefundableBalanceCents(null);
      setError("");
      setLoadError("");
      setRefreshError("");
      setAmbiguousWarning(false);
      setReadyState({ contextKey: "", payments: false, archives: false, transfers: false });
    }
    contextRef.current = contextKey;
  }, [contextKey, idempotency]);

  const paymentsReady = readyState.contextKey === contextKey && readyState.payments;
  const archivesReady = readyState.contextKey === contextKey && readyState.archives;
  const transfersReady = readyState.contextKey === contextKey && readyState.transfers;
  const paymentFormReady = Boolean(accountId);
  const currentProperties = useMemo(
    () => properties.filter((property) => !property.archivedAt),
    [properties],
  );
  const selectedFormProperty = useMemo(
    () => currentProperties.find((item) => String(item._id) === form.propertyId) || null,
    [currentProperties, form.propertyId],
  );
  const selectedPropertyActive =
    selectedPayment &&
    currentProperties.some((property) => String(property._id) === String(selectedPayment.propertyId));

  const propertyTitleById = useMemo(() => {
    const map = new Map();
    for (const property of [...properties, ...archives]) {
      if (property?._id && property.title) map.set(String(property._id), property.title);
    }
    return map;
  }, [properties, archives]);

  const accountNameById = useMemo(() => {
    const map = new Map();
    for (const account of accounts) {
      if (account?._id) {
        map.set(
          String(account._id),
          account.name || t(account.type === "agency" ? "accountContext.agency" : "accountContext.personalAccount"),
        );
      }
    }
    return map;
  }, [accounts, t]);

  const propertyLabel = (id) => {
    const title = propertyTitleById.get(String(id));
    return title ? `${title}` : `${t("propertyFinance.propertyFallback")} (${String(id).slice(-6)})`;
  };
  const accountLabel = (id) => {
    const name = accountNameById.get(String(id));
    return name || `${t("propertyFinance.accountFallback")} (${String(id).slice(-6)})`;
  };
  const actorLabel = (actorId) => {
    if (user?._id && String(actorId) === String(user._id)) return t("propertyFinance.selfActor");
    return `${t("propertyFinance.actorFallback")} (${String(actorId).slice(-6)})`;
  };

  const load = useCallback(async ({ isRefresh = false, preserveRefreshError = false } = {}) => {
    if (!accountId) return true;
    const snapshot = contextKey;
    const translate = tRef.current;
    if (isRefresh) {
      if (!preserveRefreshError) setRefreshError("");
    } else {
      setLoadError("");
    }

    const { paymentsResult, archivesResult, transfersResult } = await loadPropertyFinanceData({
      accountId,
      canManageFinance,
      canTransfer,
      paymentPage,
      filters,
      listPayments: listPropertyPayments,
      listArchives: listArchivedProperties,
      listTransfers: listPropertyTransfers,
    });

    if (contextRef.current !== snapshot) return true;

    const errors = [];
    let nextPaymentsReady = false;
    let nextArchivesReady = false;
    let nextTransfersReady = false;

    if (paymentsResult.status === "fulfilled") {
      if (paymentsResult.value !== null) {
        setPayments(paymentsResult.value.data.payments || []);
        setPaymentPagination(paymentsResult.value.data.pagination || { page: paymentPage, totalPages: 1 });
        nextPaymentsReady = true;
      }
    } else {
      errors.push(
        getApiErrorMessage(paymentsResult.reason, translate, translate("propertyFinance.loadError")),
      );
    }

    if (archivesResult.status === "fulfilled") {
      setArchives(Array.isArray(archivesResult.value.data) ? archivesResult.value.data : []);
      nextArchivesReady = true;
    } else {
      errors.push(getApiErrorMessage(archivesResult.reason, translate, translate("propertyFinance.loadError")));
    }

    if (transfersResult.status === "fulfilled") {
      setTransfers(transfersResult.value.data.transfers || []);
      nextTransfersReady = true;
    } else {
      errors.push(getApiErrorMessage(transfersResult.reason, translate, translate("propertyFinance.loadError")));
    }

    setReadyState((previous) => ({
      contextKey: snapshot,
      payments: nextPaymentsReady || (previous.contextKey === snapshot && previous.payments),
      archives: nextArchivesReady || (previous.contextKey === snapshot && previous.archives),
      transfers: nextTransfersReady || (previous.contextKey === snapshot && previous.transfers),
    }));

    if (errors.length > 0) {
      const message = errors[0];
      if (isRefresh) setRefreshError(message);
      else setLoadError(message);
      return false;
    }
    return true;
  }, [accountId, canManageFinance, canTransfer, contextKey, filters, paymentPage]);

  useEffect(() => {
    const timer = setTimeout(load, 0);
    return () => clearTimeout(timer);
  }, [load, retry]);

  const updateFilter = (field, value) => {
    setFilters((previous) => ({ ...previous, [field]: value }));
    setPaymentPage(1);
  };

  const openPayment = async (payment, page = 1, { isRefresh = false } = {}) => {
    const snapshot = contextKey;
    setSelectedPayment(payment);
    setRelatedPage(page);
    setRelatedLoading(true);
    try {
      const result = await relatedPropertyRecords(accountId, payment.id, page);
      if (contextRef.current !== snapshot) return;
      setRelated(result.data.records || []);
      setRelatedPagination(result.data.pagination || { page, totalPages: 1 });
      setRefundableBalanceCents(result.data.refundableBalanceCents);
    } catch (requestError) {
      if (contextRef.current === snapshot) {
        const message = getApiErrorMessage(requestError, tRef.current, tRef.current("propertyFinance.loadError"));
        if (isRefresh) setRefreshError(message);
        else setError(message);
      }
    } finally {
      if (contextRef.current === snapshot) setRelatedLoading(false);
    }
  };

  const submitPayment = async (event) => {
    event.preventDefault();
    await executeWithSingleFlightLock(submitLockRef, async () => {
      setBusy(true);
      setError("");
      setRefreshError("");
      setAmbiguousWarning(false);
      const scope = `payment:${accountId}`;
      let mutated = false;
      try {
        const property = currentProperties.find((item) => String(item._id) === form.propertyId);
        if (!property || !form.paymentDate) throw new Error("invalidPayment");
        const trimmedRentalPeriod = form.rentalPeriod.trim();
        if (property.listingType === "rent" && trimmedRentalPeriod && !isValidRentalPeriodString(trimmedRentalPeriod)) {
          throw new Error("invalidRentalPeriod");
        }
        const amountCents = decimalToCents(form.amount);
        const body = {
          propertyId: form.propertyId,
          transactionType: property.listingType,
          amountCents,
          currency: "USD",
          paymentMethod: form.paymentMethod,
          paymentDate: form.paymentDate,
          rentalPeriod: property.listingType === "rent" && trimmedRentalPeriod ? trimmedRentalPeriod : null,
          reference: form.reference.trim(),
          notes: form.notes.trim(),
        };
        const idempotencyKey = idempotency.getKey(scope, body);
        await createPropertyPayment(accountId, body, idempotencyKey);
        idempotency.settle(scope, null);
        mutated = true;
        setForm({ ...form, amount: "", rentalPeriod: "", reference: "", notes: "" });
      } catch (requestError) {
        if (requestError.message === "invalidRentalPeriod") {
          setError(t("propertyFinance.invalidRentalPeriod"));
        } else if (requestError.message === "invalidAmount" || requestError.message === "invalidPayment") {
          setError(t("propertyFinance.invalidAmountDate"));
        } else {
          idempotency.settle(scope, requestError);
          setAmbiguousWarning(idempotency.isAmbiguousError(requestError));
          setError(getApiErrorMessage(requestError, t, t("propertyFinance.saveError")));
        }
      } finally {
        setBusy(false);
      }
      if (mutated) {
        await load({ isRefresh: true });
        onChanged?.();
      }
    });
  };

  const submitChild = async (kind) => {
    if (!selectedPayment) return;
    if (!child.reason.trim()) {
      setError(t("propertyFinance.reasonRequired"));
      return;
    }
    let cents;
    try {
      cents = decimalToCents(child.amount);
    } catch {
      setError(t("propertyFinance.invalidAmountDate"));
      return;
    }
    const body = kind === "adjustment"
      ? {
          amountCents: child.negative ? `-${cents}` : cents,
          adjustmentDate: child.date,
          reason: child.reason.trim(),
          reference: child.reference.trim(),
          notes: child.notes.trim(),
        }
      : {
          amountCents: cents,
          refundDate: child.date,
          paymentMethod: child.paymentMethod,
          reason: child.reason.trim(),
          reference: child.reference.trim(),
          notes: child.notes.trim(),
        };
    const scope = `${kind}:${accountId}:${selectedPayment.id}`;
    setBusy(true);
    setError("");
    setRefreshError("");
    setAmbiguousWarning(false);
    try {
      const result = await runChildMutationAndRefresh({
        lockRef: submitLockRef,
        kind,
        accountId,
        paymentId: selectedPayment.id,
        body,
        idempotency,
        scope,
        createAdjustment: createPropertyAdjustment,
        createRefund: createPropertyRefund,
        refreshRelated: () => openPayment(selectedPayment, 1, { isRefresh: true }),
        refreshList: () => load({ isRefresh: true, preserveRefreshError: true }),
      });
      if (!result.skipped && result.value?.mutated) {
        setChild({ ...child, amount: "", reason: "", reference: "", notes: "" });
        onChanged?.();
      }
    } catch (requestError) {
      idempotency.settle(scope, requestError);
      setAmbiguousWarning(idempotency.isAmbiguousError(requestError));
      setError(getApiErrorMessage(requestError, t, t("propertyFinance.saveError")));
    } finally {
      setBusy(false);
    }
  };

  const confirmArchive = async () => {
    if (!archiveTarget) return;
    await executeWithSingleFlightLock(submitLockRef, async () => {
      const property = archiveTarget;
      setArchiveTarget(null);
      setBusy(true);
      setError("");
      setRefreshError("");
      setAmbiguousWarning(false);
      let mutated = false;
      try {
        await archiveProperty(accountId, property._id);
        mutated = true;
      } catch (requestError) {
        setError(getApiErrorMessage(requestError, t, t("propertyFinance.saveError")));
      } finally {
        setBusy(false);
      }
      if (mutated) {
        await load({ isRefresh: true });
        onChanged?.();
      }
    });
  };

  const doTransfer = async (event) => {
    event.preventDefault();
    await executeWithSingleFlightLock(submitLockRef, async () => {
      setBusy(true);
      setError("");
      setRefreshError("");
      setAmbiguousWarning(false);
      const scope = `transfer:${accountId}`;
      let mutated = false;
      try {
        const targetAccountId = transferForm.targetAccountId.trim();
        if (!isValidObjectIdString(targetAccountId)) {
          throw new Error("invalidTargetAccount");
        }
        const body = { propertyId: transferForm.propertyId, targetAccountId };
        const idempotencyKey = idempotency.getKey(scope, body);
        await initiatePropertyTransfer(accountId, body, idempotencyKey);
        idempotency.settle(scope, null);
        mutated = true;
        setTransferForm({ propertyId: "", targetAccountId: "" });
      } catch (requestError) {
        if (requestError.message === "invalidTargetAccount") {
          setError(t("propertyFinance.invalidTargetAccount"));
        } else {
          idempotency.settle(scope, requestError);
          setAmbiguousWarning(idempotency.isAmbiguousError(requestError));
          setError(getApiErrorMessage(requestError, t, t("propertyFinance.saveError")));
        }
      } finally {
        setBusy(false);
      }
      if (mutated) {
        await load({ isRefresh: true });
      }
    });
  };

  const respondTransfer = async (transfer, accept) => {
    await executeWithSingleFlightLock(submitLockRef, async () => {
      setBusy(true);
      setError("");
      setRefreshError("");
      setAmbiguousWarning(false);
      let mutated = false;
      try {
        if (accept) await acceptPropertyTransfer(accountId, transfer.id);
        else await rejectPropertyTransfer(accountId, transfer.id);
        mutated = true;
      } catch (requestError) {
        setError(getApiErrorMessage(requestError, t, t("propertyFinance.saveError")));
      } finally {
        setBusy(false);
      }
      if (mutated) {
        await load({ isRefresh: true });
        onChanged?.();
      }
    });
  };

  const hasFilters = Object.values(filters).some(Boolean);

  return (
    <section className="space-y-5" aria-labelledby="property-finance-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="property-finance-title" className="text-xl font-bold text-brand-navy">
          {canManageFinance ? t("propertyFinance.title") : t("propertyFinance.tabArchived")}
        </h2>
        <button
          type="button"
          className="rounded-lg border px-3 py-2 text-sm font-semibold hover:bg-slate-50"
          onClick={() => setRetry((value) => value + 1)}
        >
          {t("propertyFinance.refresh")}
        </button>
      </div>

      {!canManageFinance && (
        <p role="status" className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
          {t("propertyFinance.memberArchivedOnly")}
        </p>
      )}

      {loadError && (
        <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          {loadError}
        </div>
      )}

      {refreshError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <span>{refreshError}</span>
          <button
            type="button"
            className="rounded border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold hover:bg-amber-100"
            onClick={() => setRetry((value) => value + 1)}
          >
            {t("propertyFinance.refresh")}
          </button>
        </div>
      )}

      {error && (
        <div role="alert" className="space-y-1.5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <p>{error}</p>
          {ambiguousWarning && (
            <p className="rounded bg-amber-50 p-2 text-xs text-amber-900">
              {t("propertyFinance.ambiguousRetryWarning")}
            </p>
          )}
        </div>
      )}

      {canManageFinance && (
        <>
          <form onSubmit={submitPayment} className="grid gap-3 rounded-2xl border bg-white p-4 sm:grid-cols-2 lg:grid-cols-3">
            <h3 className="font-bold sm:col-span-2 lg:col-span-3">{t("propertyFinance.recordPayment")}</h3>
            <label className="text-xs font-semibold text-slate-600">
              {t("propertyFinance.property")}
              <select
                required
                disabled={!paymentFormReady || busy}
                aria-label={t("propertyFinance.property")}
                value={form.propertyId}
                onChange={(event) => setForm({ ...form, propertyId: event.target.value, rentalPeriod: "" })}
                className="mt-1 w-full rounded-lg border p-2 text-sm"
              >
                <option value="">{t("propertyFinance.chooseProperty")}</option>
                {(paymentFormReady ? currentProperties : [])
                  .filter((property) => property.status === "approved")
                  .map((property) => (
                    <option key={property._id} value={property._id}>
                      {property.title} · {t(`propertyFinance.${property.listingType}`)}
                    </option>
                  ))}
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-600">
              {t("propertyFinance.amount")}
              <input
                required
                inputMode="decimal"
                aria-label={t("propertyFinance.amount")}
                placeholder="0.00"
                value={form.amount}
                onChange={(event) => setForm({ ...form, amount: event.target.value })}
                className="mt-1 w-full rounded-lg border p-2 text-sm"
              />
            </label>
            <label className="text-xs font-semibold text-slate-600">
              {t("propertyFinance.method")}
              <select
                value={form.paymentMethod}
                aria-label={t("propertyFinance.method")}
                onChange={(event) => setForm({ ...form, paymentMethod: event.target.value })}
                className="mt-1 w-full rounded-lg border p-2 text-sm"
              >
                {["ZAAD", "eDahab", "Bank Account", "Cash"].map((method) => (
                  <option key={method} value={method}>{t(methodLabelKey(method))}</option>
                ))}
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-600">
              {t("propertyFinance.date")}
              <input
                required
                type="date"
                value={form.paymentDate}
                aria-label={t("propertyFinance.date")}
                onChange={(event) => setForm({ ...form, paymentDate: event.target.value })}
                className="mt-1 w-full rounded-lg border p-2 text-sm"
              />
            </label>
            {selectedFormProperty?.listingType === "rent" && (
              <label className="text-xs font-semibold text-slate-600">
                {t("propertyFinance.rentalPeriod")}
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={7}
                  aria-label={t("propertyFinance.rentalPeriod")}
                  placeholder={t("propertyFinance.rentalPeriodPlaceholder")}
                  value={form.rentalPeriod}
                  onChange={(event) => setForm({ ...form, rentalPeriod: event.target.value })}
                  className="mt-1 w-full rounded-lg border p-2 text-sm"
                />
              </label>
            )}
            <label className="text-xs font-semibold text-slate-600">
              {t("propertyFinance.reference")}
              <input
                type="text"
                maxLength={120}
                aria-label={t("propertyFinance.reference")}
                value={form.reference}
                onChange={(event) => setForm({ ...form, reference: event.target.value })}
                className="mt-1 w-full rounded-lg border p-2 text-sm"
              />
            </label>
            <label className="text-xs font-semibold text-slate-600 sm:col-span-2 lg:col-span-3">
              {t("propertyFinance.notes")}
              <textarea
                rows={2}
                maxLength={1000}
                aria-label={t("propertyFinance.notes")}
                value={form.notes}
                onChange={(event) => setForm({ ...form, notes: event.target.value })}
                className="mt-1 w-full rounded-lg border p-2 text-sm"
              />
            </label>
            <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-2 lg:col-span-3">
              <p className="text-xs text-slate-600">{t("propertyFinance.confirmedDisclosure")}</p>
              <button disabled={!paymentFormReady || busy} className="rounded-lg bg-brand-navy px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                {t("propertyFinance.recordPayment")}
              </button>
            </div>
          </form>

          <div className="overflow-x-auto rounded-2xl border bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-bold">{t("propertyFinance.history")}</h3>
              {hasFilters && (
                <button
                  type="button"
                  onClick={() => { setFilters(EMPTY_FILTERS); setPaymentPage(1); }}
                  className="text-xs font-semibold text-brand-navy underline"
                >
                  {t("propertyFinance.clearFilters")}
                </button>
              )}
            </div>

            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5" aria-label={t("propertyFinance.filters")}>
              <select
                aria-label={t("propertyFinance.property")}
                value={filters.propertyId}
                onChange={(event) => updateFilter("propertyId", event.target.value)}
                className="rounded-lg border p-2 text-xs"
              >
                <option value="">{t("propertyFinance.allProperties")}</option>
                {[...properties, ...archives].map((property) => (
                  <option key={property._id} value={property._id}>{property.title}</option>
                ))}
              </select>
              <select
                aria-label={t("propertyFinance.type")}
                value={filters.transactionType}
                onChange={(event) => updateFilter("transactionType", event.target.value)}
                className="rounded-lg border p-2 text-xs"
              >
                <option value="">{t("propertyFinance.allTypes")}</option>
                <option value="sale">{t("propertyFinance.sale")}</option>
                <option value="rent">{t("propertyFinance.rent")}</option>
              </select>
              <select
                aria-label={t("propertyFinance.method")}
                value={filters.paymentMethod}
                onChange={(event) => updateFilter("paymentMethod", event.target.value)}
                className="rounded-lg border p-2 text-xs"
              >
                <option value="">{t("propertyFinance.allMethods")}</option>
                {["ZAAD", "eDahab", "Bank Account", "Cash"].map((method) => (
                  <option key={method} value={method}>{t(methodLabelKey(method))}</option>
                ))}
              </select>
              <input
                type="date"
                aria-label={t("propertyFinance.fromDate")}
                value={filters.fromDate}
                onChange={(event) => updateFilter("fromDate", event.target.value)}
                className="rounded-lg border p-2 text-xs"
              />
              <input
                type="date"
                aria-label={t("propertyFinance.toDate")}
                value={filters.toDate}
                onChange={(event) => updateFilter("toDate", event.target.value)}
                className="rounded-lg border p-2 text-xs"
              />
            </div>

            {!paymentsReady ? (
              <p role="status" className="mt-3 text-sm text-slate-600">{t("agentDashboardMetrics.loading")}</p>
            ) : payments.length ? (
              <>
                <table className="mt-3 w-full min-w-[44rem] text-left text-sm">
                  <thead>
                    <tr className="border-b text-slate-500">
                      <th className="p-2">{t("propertyFinance.date")}</th>
                      <th className="p-2">{t("propertyFinance.property")}</th>
                      <th className="p-2">{t("propertyFinance.type")}</th>
                      <th className="p-2">{t("propertyFinance.method")}</th>
                      <th className="p-2">{t("propertyFinance.amount")}</th>
                      <th className="p-2">{t("propertyFinance.status")}</th>
                      <th className="p-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {payments.map((payment) => (
                      <tr key={payment.id} className="border-b">
                        <td className="p-2 whitespace-nowrap">
                          {payment.paymentDate}
                          {payment.rentalPeriod && (
                            <span className="block text-xs text-slate-500">{payment.rentalPeriod}</span>
                          )}
                        </td>
                        <td className="p-2">{propertyLabel(payment.propertyId)}</td>
                        <td className="p-2">{t(`propertyFinance.${payment.transactionType}`)}</td>
                        <td className="p-2">{t(methodLabelKey(payment.paymentMethod))}</td>
                        <td className="p-2 font-semibold">{formatUsdCents(payment.amountCents, language)}</td>
                        <td className="p-2">{t("propertyFinance.confirmed")}</td>
                        <td className="p-2 text-right">
                          <button type="button" className="font-semibold text-brand-navy underline" onClick={() => openPayment(payment)}>
                            {t("propertyFinance.details")}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="mt-3 flex items-center justify-between">
                  <button
                    type="button"
                    disabled={paymentPage <= 1}
                    onClick={() => setPaymentPage((page) => Math.max(1, page - 1))}
                    className="rounded border px-3 py-2 disabled:opacity-40"
                  >
                    {t("subscriptionPayments.previous")}
                  </button>
                  <span className="text-sm">{paymentPage} / {Math.max(paymentPagination.totalPages || 0, 1)}</span>
                  <button
                    type="button"
                    disabled={paymentPage >= paymentPagination.totalPages}
                    onClick={() => setPaymentPage((page) => page + 1)}
                    className="rounded border px-3 py-2 disabled:opacity-40"
                  >
                    {t("subscriptionPayments.next")}
                  </button>
                </div>
              </>
            ) : (
              <p className="mt-3 text-sm text-slate-600">{t("propertyFinance.empty")}</p>
            )}
          </div>

          {selectedPayment && paymentsReady && (
            <div className="space-y-3 rounded-2xl border bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-bold">
                  {t("propertyFinance.related")}: {formatUsdCents(selectedPayment.amountCents, language)}
                </h3>
                <span className="text-xs text-slate-500">{propertyLabel(selectedPayment.propertyId)}</span>
              </div>
              {(selectedPayment.reference || selectedPayment.notes || selectedPayment.rentalPeriod) && (
                <dl className="grid gap-2 rounded-xl bg-slate-50 p-3 text-xs sm:grid-cols-3">
                  {selectedPayment.rentalPeriod && (
                    <div><dt className="font-semibold text-slate-500">{t("propertyFinance.rentalPeriod")}</dt><dd className="mt-0.5">{selectedPayment.rentalPeriod}</dd></div>
                  )}
                  {selectedPayment.reference && (
                    <div><dt className="font-semibold text-slate-500">{t("propertyFinance.reference")}</dt><dd className="mt-0.5 break-words">{selectedPayment.reference}</dd></div>
                  )}
                  {selectedPayment.notes && (
                    <div className="sm:col-span-3"><dt className="font-semibold text-slate-500">{t("propertyFinance.notes")}</dt><dd className="mt-0.5 whitespace-pre-line break-words">{selectedPayment.notes}</dd></div>
                  )}
                </dl>
              )}

              {relatedLoading ? (
                <p role="status" className="text-sm text-slate-600">{t("propertyFinance.loadingRelated")}</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {related.map((record) => (
                    <li key={record.id} className="rounded-lg border border-slate-100 bg-slate-50 p-2.5">
                      <p className="font-semibold">
                        {record.recordType === "refund" ? t("propertyFinance.refund") : t("propertyFinance.adjustment")}
                        {" · "}
                        {record.refundDate || record.adjustmentDate}
                        {" · "}
                        {formatUsdCents(record.amountCents, language)}
                        {record.recordType === "refund" && record.paymentMethod
                          ? ` · ${t(methodLabelKey(record.paymentMethod))}`
                          : ""}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-700">{record.reason}</p>
                      {(record.reference || record.notes) && (
                        <p className="mt-0.5 text-xs text-slate-500">
                          {[record.reference, record.notes].filter(Boolean).join(" — ")}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {relatedPagination.totalPages > 1 && (
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    disabled={relatedPage <= 1 || relatedLoading}
                    onClick={() => openPayment(selectedPayment, relatedPage - 1)}
                    className="rounded border px-3 py-2 disabled:opacity-40"
                  >
                    {t("subscriptionPayments.previous")}
                  </button>
                  <span className="text-sm">{relatedPage} / {relatedPagination.totalPages}</span>
                  <button
                    type="button"
                    disabled={relatedPage >= relatedPagination.totalPages || relatedLoading}
                    onClick={() => openPayment(selectedPayment, relatedPage + 1)}
                    className="rounded border px-3 py-2 disabled:opacity-40"
                  >
                    {t("subscriptionPayments.next")}
                  </button>
                </div>
              )}

              {selectedPropertyActive ? <div className="grid gap-3 border-t pt-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <input
                    inputMode="decimal"
                    aria-label={t("propertyFinance.amount")}
                    placeholder={t("propertyFinance.amount")}
                    value={child.amount}
                    onChange={(event) => setChild({ ...child, amount: event.target.value })}
                    className="w-full rounded-lg border p-2 text-sm"
                  />
                  <input
                    type="date"
                    value={child.date}
                    aria-label={t("propertyFinance.date")}
                    onChange={(event) => setChild({ ...child, date: event.target.value })}
                    className="w-full rounded-lg border p-2 text-sm"
                  />
                  <input
                    aria-label={t("propertyFinance.reason")}
                    placeholder={t("propertyFinance.reason")}
                    value={child.reason}
                    onChange={(event) => setChild({ ...child, reason: event.target.value })}
                    className="w-full rounded-lg border p-2 text-sm"
                  />
                  <input
                    aria-label={t("propertyFinance.reference")}
                    placeholder={t("propertyFinance.reference")}
                    maxLength={120}
                    value={child.reference}
                    onChange={(event) => setChild({ ...child, reference: event.target.value })}
                    className="w-full rounded-lg border p-2 text-sm"
                  />
                  <input
                    aria-label={t("propertyFinance.notes")}
                    placeholder={t("propertyFinance.notes")}
                    maxLength={1000}
                    value={child.notes}
                    onChange={(event) => setChild({ ...child, notes: event.target.value })}
                    className="w-full rounded-lg border p-2 text-sm"
                  />
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={Boolean(child.negative)}
                      onChange={(event) => setChild({ ...child, negative: event.target.checked })}
                    />
                    {t("propertyFinance.negativeAdjustment")}
                  </label>
                  <button type="button" disabled={busy} onClick={() => submitChild("adjustment")} className="rounded-lg border px-3 py-2 text-sm font-semibold hover:bg-slate-50">
                    {t("propertyFinance.createAdjustment")}
                  </button>
                </div>
                <div className="space-y-2">
                  <p className="text-sm font-semibold">
                    {t("propertyFinance.refundRemaining")}:{" "}
                    {refundableBalanceCents === null ? "—" : formatUsdCents(refundableBalanceCents, language)}
                  </p>
                  <label className="block text-xs font-semibold text-slate-600">
                    {t("propertyFinance.refundMethod")}
                    <select
                      value={child.paymentMethod}
                      aria-label={t("propertyFinance.refundMethod")}
                      onChange={(event) => setChild({ ...child, paymentMethod: event.target.value })}
                      className="mt-1 w-full rounded-lg border p-2 text-sm"
                    >
                      {["ZAAD", "eDahab", "Bank Account", "Cash"].map((method) => (
                        <option key={method} value={method}>{t(methodLabelKey(method))}</option>
                      ))}
                    </select>
                  </label>
                  <button type="button" disabled={busy} onClick={() => submitChild("refund")} className="rounded-lg border px-3 py-2 text-sm font-semibold hover:bg-slate-50">
                    {t("propertyFinance.createRefund")}
                  </button>
                </div>
              </div> : <p className="text-sm text-slate-600">{t("propertyFinance.historyOnly")}</p>}
            </div>
          )}
        </>
      )}

      <div className="rounded-2xl border bg-white p-4">
        <h3 className="font-bold">{t("propertyFinance.archived")}</h3>
        {!archivesReady ? (
          <p role="status" className="mt-2 text-sm text-slate-600">{t("agentDashboardMetrics.loading")}</p>
        ) : archives.length ? (
          <ul className="mt-2 space-y-2 text-sm">
            {archives.map((property) => (
              <li key={property._id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2">
                <span>
                  {property.title} ·{" "}
                  {property.archivedAt ? new Date(property.archivedAt).toLocaleDateString(language === "en" ? "en-US" : "so-SO") : ""}
                </span>
                <span className="text-xs text-slate-500">{t("propertyFinance.historyPreserved")}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-slate-600">{t("propertyFinance.noArchived")}</p>
        )}
        {archivesReady && canManageProperty && currentProperties.map((property) => (
          <button
            key={property._id}
            type="button"
            disabled={busy}
            onClick={() => setArchiveTarget(property)}
            className="mr-2 mt-3 rounded-lg border px-3 py-2 text-sm hover:bg-slate-50 disabled:opacity-50"
          >
            {t("propertyFinance.archive")} · {property.title}
          </button>
        ))}
      </div>

      {canTransfer && (
        <div className="space-y-3 rounded-2xl border bg-white p-4">
          <h3 className="font-bold">{t("propertyFinance.transfers")}</h3>
          <form onSubmit={doTransfer} className="grid gap-3 sm:grid-cols-3">
            <select
              required
              disabled={!transfersReady || busy}
              value={transferForm.propertyId}
              onChange={(event) => setTransferForm({ ...transferForm, propertyId: event.target.value })}
              className="rounded-lg border p-2 text-sm"
            >
              <option value="">{t("propertyFinance.chooseProperty")}</option>
              {(transfersReady ? currentProperties : [])
                .filter((property) => property.status === "approved")
                .map((property) => (
                  <option key={property._id} value={property._id}>{property.title}</option>
                ))}
            </select>
            <div>
              <input
                required
                disabled={!transfersReady || busy}
                value={transferForm.targetAccountId}
                onChange={(event) => setTransferForm({ ...transferForm, targetAccountId: event.target.value.trim() })}
                aria-label={t("propertyFinance.targetAccount")}
                placeholder={t("propertyFinance.targetAccount")}
                maxLength={24}
                className="w-full rounded-lg border p-2 text-sm"
              />
              {transferForm.targetAccountId && !isValidObjectIdString(transferForm.targetAccountId) && (
                <p className="mt-1 text-xs text-red-600">{t("propertyFinance.invalidTargetAccount")}</p>
              )}
            </div>
            <button disabled={!transfersReady || busy} className="self-start rounded-lg bg-brand-navy px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
              {t("propertyFinance.initiateTransfer")}
            </button>
          </form>

          {transfersReady && transfers.map((transfer) => (
            <div key={transfer.id} className="space-y-2 border-t py-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-brand-navy">{propertyLabel(transfer.propertyId)}</span>
                  <span className="mx-2 text-slate-400">·</span>
                  <span>{t(`propertyFinance.transfer_${transfer.state}`)}</span>
                  <p className="text-xs text-slate-500">
                    {t("propertyFinance.sourceAccount")}: {accountLabel(transfer.sourceAccountId)}
                    {" → "}
                    {t("propertyFinance.targetAccountLabel")}: {accountLabel(transfer.targetAccountId)}
                  </p>
                </div>
                {transfer.state === "awaiting_target_acceptance" && transfer.targetAccountId === accountId && (
                  <span className="flex gap-2">
                    <button type="button" disabled={busy} onClick={() => respondTransfer(transfer, true)} className="rounded border px-3 py-1 text-xs font-semibold hover:bg-emerald-50">
                      {t("propertyFinance.accept")}
                    </button>
                    <button type="button" disabled={busy} onClick={() => respondTransfer(transfer, false)} className="rounded border px-3 py-1 text-xs font-semibold hover:bg-red-50">
                      {t("propertyFinance.reject")}
                    </button>
                  </span>
                )}
              </div>
              <ul className="text-xs text-slate-600">
                {transfer.events.map((event, index) => (
                  <li key={`${event.type}-${index}`}>
                    {t(`propertyFinance.transferEvent_${event.type}`)} ·{" "}
                    {new Date(event.at).toLocaleString(language === "en" ? "en-US" : "so-SO")} ·{" "}
                    {actorLabel(event.actorUserId)}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {archiveTarget && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4"
          role="presentation"
          onMouseDown={(event) => { if (event.target === event.currentTarget) setArchiveTarget(null); }}
        >
          <section role="alertdialog" aria-modal="true" aria-labelledby="archive-confirm-title" className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <h3 id="archive-confirm-title" className="text-lg font-bold text-brand-navy">
              {t("propertyFinance.archiveConfirmTitle")}
            </h3>
            <p className="mt-2 text-sm font-semibold text-slate-800">{archiveTarget.title}</p>
            <p className="mt-2 text-sm text-slate-600">{t("propertyFinance.archiveConfirm")}</p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setArchiveTarget(null)}
                className="rounded-lg border px-3 py-2 text-sm font-semibold"
              >
                {t("propertyFinance.archiveCancel")}
              </button>
              <button
                type="button"
                onClick={confirmArchive}
                className="rounded-lg bg-red-700 px-3 py-2 text-sm font-semibold text-white hover:bg-red-800"
              >
                {t("propertyFinance.archiveConfirmButton")}
              </button>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
