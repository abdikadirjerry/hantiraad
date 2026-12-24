import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock3,
  DollarSign,
  Filter,
  Plus,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
  Wallet,
  X,
  XCircle,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import API from "../api/axios";
import { useLanguage } from "../context/useLanguage";
import { getApiErrorKey } from "../utils/localizedError";

const TRANSACTION_TYPES = [
  "platform_commission",
  "subscription",
  "service_fee",
  "buyer_payment",
  "seller_payout",
  "refund",
];

const TYPE_LABELS = {
  platform_commission: ["Komishanka", "Platform commission"],
  subscription: ["Isdiiwaangelin", "Subscription"],
  service_fee: ["Khidmad adeeg", "Service fee"],
  buyer_payment: ["Lacagta iibsadaha", "Buyer payment"],
  seller_payout: ["Lacagta iibiyaha", "Seller payout"],
  refund: ["Lacag celin", "Refund"],
};

const CHART_COLORS = ["#047857", "#0f766e", "#d97706", "#64748b"];

const initialForm = {
  type: "platform_commission",
  amount: "",
  payer: "",
  payee: "",
  property: "",
  originalTransaction: "",
  paymentDate: new Date().toISOString().slice(0, 10),
  reference: "",
  description: "",
};

const money = (value) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);

const dateLabel = (value, language) => {
  if (!value) return "—";

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleDateString(language === "en" ? "en-US" : "so-SO");
};


export default function FinancialDashboard({ language = "so" }) {
  const isEnglish = language === "en";
  const tr = useCallback((so, en) => (isEnglish ? en : so), [isEnglish]);
  const { t } = useLanguage();

  const toMessageState = useCallback(
    (error, so, en) => ({ key: getApiErrorKey(error), so, en }),
    [],
  );

  const renderMessage = (message) => {
    if (!message) return "";
    if (typeof message === "string") return message;
    if (message.key) return t(message.key);
    return isEnglish ? message.en : message.so;
  };

  const showNotice = (type, so, en) => setNotice({ type, so, en });
  const showNoticeError = (error, so, en) =>
    setNotice({ type: "error", key: getApiErrorKey(error), so, en });

  const [summary, setSummary] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 10,
    total: 0,
    totalPages: 0,
  });

  const [filters, setFilters] = useState({
    type: "",
    status: "",
    search: "",
  });

  const [appliedFilters, setAppliedFilters] = useState({
    type: "",
    status: "",
  });

  const [dateInputs, setDateInputs] = useState({
    from: "",
    to: "",
  });

  const [appliedDates, setAppliedDates] = useState({
    from: "",
    to: "",
  });

  const trRef = useRef(tr);

  useEffect(() => {
    trRef.current = tr;
  }, [tr]);

  const [form, setForm] = useState(initialForm);
  const [showForm, setShowForm] = useState(false);
  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectReason, setRejectReason] = useState("");

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [processingId, setProcessingId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(null);

  const [formError, setFormError] = useState("");
  const [rejectError, setRejectError] = useState("");

  const queryString = useCallback((values) => {
    const params = new URLSearchParams();

    Object.entries(values).forEach(([key, value]) => {
      if (value !== "" && value !== null && value !== undefined) {
        params.set(key, value);
      }
    });

    return params.toString();
  }, []);

  const loadTransactions = useCallback(
    async (page = 1, dates = appliedDates, activeFilters = appliedFilters) => {
      const apiFilters = {
        type: activeFilters.type,
        status: activeFilters.status,
        from: dates.from,
        to: dates.to,
      };
      const query = queryString({
        ...apiFilters,
        page,
        limit: pagination.limit,
      });

      try {
        const response = await API.get(`/financial/transactions?${query}`);

        setTransactions(response.data.transactions || []);
        setPagination(response.data.pagination);
        setError("");
        return true;
      } catch (requestError) {
        setError(
          toMessageState(
            requestError,
            "Transactions lama soo gelin karin.",
            "Transactions could not be loaded.",
          ),
        );
        return false;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tr kept for memoization parity; message state stored as keys/pairs
    [appliedDates, appliedFilters, pagination.limit, queryString, tr, toMessageState],
  );

  const loadDashboard = useCallback(
    async (page = 1, dates = appliedDates, activeFilters = appliedFilters) => {
      setError("");

      try {
        const summaryQuery = queryString(dates);
        const transactionsQuery = queryString({
          type: activeFilters.type,
          status: activeFilters.status,
          from: dates.from,
          to: dates.to,
          page,
          limit: pagination.limit,
        });

        const [summaryResponse, transactionResponse] = await Promise.all([
          API.get(`/financial/summary${summaryQuery ? `?${summaryQuery}` : ""}`),
          API.get(`/financial/transactions?${transactionsQuery}`),
        ]);

        setSummary(summaryResponse.data);
        setTransactions(transactionResponse.data.transactions || []);
        setPagination(transactionResponse.data.pagination);
        return true;
      } catch (requestError) {
        setError(
          toMessageState(
            requestError,
            "Xogta maaliyadeed lama soo gelin karin.",
            "Financial data could not be loaded.",
          ),
        );
        return false;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tr kept for memoization parity; message state stored as keys/pairs
    [appliedDates, appliedFilters, pagination.limit, queryString, tr, toMessageState],
  );

  useEffect(() => {
    let active = true;

    const load = async () => {
      setLoading(true);

      try {
        const [summaryResponse, transactionResponse] = await Promise.all([
          API.get("/financial/summary"),
          API.get("/financial/transactions?page=1&limit=10"),
        ]);

        if (!active) return;

        setSummary(summaryResponse.data);
        setTransactions(transactionResponse.data.transactions || []);
        setPagination(transactionResponse.data.pagination);
      } catch (requestError) {
        if (active) {
          setError(
            toMessageState(
              requestError,
              "Xogta lama soo gelin karin.",
              "Could not load financial data.",
            ),
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    load();

    return () => {
      active = false;
    };
  }, [toMessageState]);

  const refresh = async () => {
    setRefreshing(true);
    await loadDashboard(pagination.page);
    setRefreshing(false);
  };

  const updateFilter = (name, value) => {
    setFilters((previous) => ({
      ...previous,
      [name]: value,
    }));
  };

  const updateForm = (name, value) => {
    setForm((previous) => ({
      ...previous,
      [name]: value,
    }));
  };

  const visibleTransactions = useMemo(() => {
    const search = filters.search.trim().toLowerCase();

    if (!search) return transactions;

    return transactions.filter((item) => {
      const searchable = [
        item.description,
        item.reference,
        item.payer?.name,
        item.payee?.name,
        item.type,
        item._id,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      return searchable.includes(search);
    });
  }, [transactions, filters.search]);

  const submitTransaction = async (event) => {
    event.preventDefault();
    setFormError("");

    if (!form.description.trim() || form.description.trim().length < 3) {
      setFormError({
        so: "Fadlan geli sharaxaad ugu yaraan 3 xaraf ah.",
        en: "Enter a description with at least 3 characters.",
      });
      return;
    }

    if (form.type === "refund" && !form.originalTransaction.trim()) {
      setFormError({
        so: "Refund-ku wuxuu u baahan yahay ID-ga transaction-kii asalka ahaa.",
        en: "A refund requires the original transaction ID.",
      });
      return;
    }

    setSubmitting(true);

    try {
      const payload = {
        ...form,
        amount: Number(form.amount),
        payer: form.payer.trim() || undefined,
        payee: form.payee.trim() || undefined,
        property: form.property.trim() || undefined,
        originalTransaction:
          form.type === "refund" ? form.originalTransaction.trim() : undefined,
        reference: form.reference.trim(),
        description: form.description.trim(),
      };

      await API.post("/financial/transactions", payload);

      setForm(initialForm);
      setShowForm(false);
      showNotice(
        "success",
        "Transaction-ka waa la diiwaangeliyey, wuxuuna sugayaa xaqiijin.",
        "Transaction recorded and awaiting verification.",
      );

      await loadDashboard(1);
    } catch (requestError) {
      setFormError(
        toMessageState(
          requestError,
          "Transaction-ka lama diiwaangelin.",
          "Could not record transaction.",
        ),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const [verifyTarget, setVerifyTarget] = useState(null);

  const verifyTransaction = (transaction) => {
    setVerifyTarget(transaction);
  };

  const performVerifyTransaction = async (transaction) => {

    setProcessingId(transaction._id);

    try {
      await API.patch(`/financial/transactions/${transaction._id}/verify`);

      showNotice(
        "success",
        "Transaction-ka waa la xaqiijiyey.",
        "Transaction verified.",
      );

      await loadDashboard(pagination.page);
    } catch (requestError) {
      showNoticeError(
        requestError,
        "Xaqiijinta way fashilantay.",
        "Verification failed.",
      );
    } finally {
      setProcessingId("");
    }
  };

  const rejectTransaction = async (event) => {
    event.preventDefault();

    if (rejectReason.trim().length < 3) {
      setRejectError({
        so: "Sababtu waa inay ugu yaraan 3 xaraf noqotaa.",
        en: "The reason must contain at least 3 characters.",
      });
      return;
    }

    setProcessingId(rejectTarget._id);

    try {
      await API.patch(`/financial/transactions/${rejectTarget._id}/reject`, {
        reason: rejectReason.trim(),
      });

      showNotice(
        "success",
        "Transaction-ka waa la diiday.",
        "Transaction rejected.",
      );

      setRejectTarget(null);
      setRejectReason("");
      setRejectError("");

      await loadDashboard(pagination.page);
    } catch (requestError) {
      setRejectError(
        toMessageState(
          requestError,
          "Transaction-ka lama diidi karin.",
          "Could not reject transaction.",
        ),
      );
    } finally {
      setProcessingId("");
    }
  };

  const exportCsv = async () => {
    try {
      const apiFilters = {
        type: appliedFilters.type,
        status: appliedFilters.status,
        from: appliedDates.from,
        to: appliedDates.to,
      };
      const query = queryString(apiFilters);

      const response = await API.get(
        `/financial/export${query ? `?${query}` : ""}`,
        { responseType: "blob" },
      );

      const blob = new Blob([response.data], {
        type: "text/csv;charset=utf-8;",
      });

      const url = window.URL.createObjectURL(blob);
      const anchor = document.createElement("a");

      anchor.href = url;
      anchor.download = "hantiraad-financial-transactions.csv";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.URL.revokeObjectURL(url);

      showNotice(
        "success",
        "CSV-ga waa la soo dejiyey.",
        "CSV exported successfully.",
      );
    } catch (requestError) {
      showNoticeError(
        requestError,
        "CSV lama soo dejin karin.",
        "Could not export CSV.",
      );
    }
  };

  const applyDateRange = async (event) => {
    event.preventDefault();

    const nextDates = {
      from: dateInputs.from,
      to: dateInputs.to,
    };

    if (nextDates.from && nextDates.to && nextDates.from > nextDates.to) {
      setError({
        so: "Taariikhda bilowga kama dambayn karto taariikhda dhammaadka.",
        en: "Start date cannot be after end date.",
      });
      return;
    }

    setLoading(true);
    const loaded = await loadDashboard(1, nextDates, appliedFilters);

    if (loaded) {
      setAppliedDates(nextDates);
    }

    setLoading(false);
  };

  const applyTransactionFilters = async () => {
    const nextFilters = {
      type: filters.type,
      status: filters.status,
    };

    const loaded = await loadTransactions(1, appliedDates, nextFilters);

    if (loaded) {
      setAppliedFilters(nextFilters);
    }
  };

  const resetFilters = async () => {
    const emptyFilters = {
      type: "",
      status: "",
      search: "",
    };
    const emptyAppliedFilters = {
      type: "",
      status: "",
    };
    const emptyDates = { from: "", to: "" };

    setError("");
    setLoading(true);

    try {
      const [summaryResponse, transactionResponse] = await Promise.all([
        API.get("/financial/summary"),
        API.get(`/financial/transactions?page=1&limit=${pagination.limit}`),
      ]);

      setSummary(summaryResponse.data);
      setTransactions(transactionResponse.data.transactions || []);
      setPagination(transactionResponse.data.pagination);
      setFilters(emptyFilters);
      setAppliedFilters(emptyAppliedFilters);
      setDateInputs(emptyDates);
      setAppliedDates(emptyDates);
    } catch (requestError) {
      setError(
        toMessageState(
          requestError,
          "Xogta lama cusboonaysiin karin.",
          "Could not refresh data.",
        ),
      );
    } finally {
      setLoading(false);
    }
  };

  const revenue = summary?.revenue || {};
  const payments = summary?.payments || {};
  const transactionStats = summary?.transactions || {};
  const properties = summary?.properties || {};

  const monthlyChartData = (summary?.monthlyRevenue || []).map((item) => ({
    month: `${item._id.month}/${item._id.year}`,
    revenue: item.grossRevenue || 0,
    count: item.transactionCount || 0,
  }));

  const breakdownData = (summary?.revenueBreakdown || []).map((item) => ({
    name: TYPE_LABELS[item._id]?.[isEnglish ? 1 : 0] || item._id,
    value: item.total || 0,
  }));

  const statCards = [
    {
      label: tr("Dakhliga saafiga ah", "Net platform revenue"),
      value: money(revenue.netPlatformRevenue),
      icon: Wallet,
      color: "emerald",
      description: tr("Dakhliga kadib refunds", "Revenue after refunds"),
    },
    {
      label: tr("Dakhliga guud", "Gross platform revenue"),
      value: money(revenue.grossPlatformRevenue),
      icon: TrendingUp,
      color: "blue",
      description: tr("Ka hor lacag celinta", "Before refunds"),
    },
    {
      label: tr("Lacagaha la celiyey", "Verified refunds"),
      value: money(revenue.verifiedRefunds),
      icon: TrendingDown,
      color: "amber",
      description: tr("Refunds la xaqiijiyey", "Verified refunds"),
    },
    {
      label: tr("Lacagaha iibsadayaasha", "Buyer payments"),
      value: money(payments.buyerPayments),
      icon: DollarSign,
      color: "violet",
      description: tr("Ma aha dakhliga platform-ka", "Not platform revenue"),
    },
    {
      label: tr("Lacagaha iibiyeyaasha", "Seller payouts"),
      value: money(payments.sellerPayouts),
      icon: ArrowDownToLine,
      color: "rose",
      description: tr("Lacagaha iibiyeyaasha", "Seller payouts"),
    },
  ];

  const colorClasses = {
    emerald: "bg-emerald-50 text-emerald-700",
    blue: "bg-blue-50 text-blue-700",
    amber: "bg-amber-50 text-amber-700",
    violet: "bg-violet-50 text-violet-700",
    rose: "bg-rose-50 text-rose-700",
  };

  if (loading) {
    return (
      <div className="flex min-h-80 flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white">
        <RefreshCw className="h-8 w-8 animate-spin text-emerald-600" />
        <p className="mt-3 text-sm text-slate-500">
          {tr(
            "Xogta maaliyadeed waa la soo gelinayaa...",
            "Loading financial data...",
          )}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {notice && (
        <div
          role="status"
          className={`flex items-start gap-3 rounded-xl border p-4 ${
            notice.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-800"
          }`}
        >
          {notice.type === "success" ? (
            <CheckCircle2 className="h-5 w-5 shrink-0" />
          ) : (
            <AlertCircle className="h-5 w-5 shrink-0" />
          )}
          <p className="flex-1 text-sm font-medium">{renderMessage(notice)}</p>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label={tr("Xir", "Close")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-center justify-between rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <span>{renderMessage(error)}</span>
          <button
            type="button"
            onClick={refresh}
            className="font-semibold underline"
          >
            {tr("Mar kale isku day", "Try again")}
          </button>
        </div>
      )}

      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-2xl font-extrabold text-slate-900">
            {tr("Maamulka Maaliyadda", "Financial Management")}
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            {tr(
              "La soco dakhliga, lacagaha iyo transactions-ka HantiRaad.",
              "Monitor HantiRaad revenue, payments and transactions.",
            )}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={refresh}
            disabled={refreshing}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
            />
            {tr("Cusboonaysii", "Refresh")}
          </button>
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
          >
            <ArrowDownToLine className="h-4 w-4" />
            {tr("Soo dejiso CSV", "Export CSV")}
          </button>
          <button
            type="button"
            onClick={() => {
              setFormError("");
              setShowForm(true);
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700"
          >
            <Plus className="h-4 w-4" />
            {tr("Diiwaangeli lacag", "Record transaction")}
          </button>
        </div>
      </div>

      <form
        onSubmit={applyDateRange}
        className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-end"
      >
        <div className="flex-1">
          <label className="mb-1 block text-xs font-semibold text-slate-500">
            {tr("Taariikhda bilowga", "From date")}
          </label>
          <input
            type="date"
            value={dateInputs.from}
            onChange={(event) =>
              setDateInputs((previous) => ({
                ...previous,
                from: event.target.value,
              }))
            }
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-500"
          />
        </div>
        <div className="flex-1">
          <label className="mb-1 block text-xs font-semibold text-slate-500">
            {tr("Taariikhda dhammaadka", "To date")}
          </label>
          <input
            type="date"
            value={dateInputs.to}
            min={dateInputs.from || undefined}
            onChange={(event) =>
              setDateInputs((previous) => ({
                ...previous,
                to: event.target.value,
              }))
            }
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-500"
          />
        </div>
        <button
          type="submit"
          className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
        >
          {tr("Codso", "Apply")}
        </button>
        <button
          type="button"
          onClick={resetFilters}
          className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50"
        >
          {tr("Nadiifi", "Reset")}
        </button>
      </form>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {statCards.map((card) => {
          const Icon = card.icon;

          return (
            <div
              key={card.label}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500">
                  {card.label}
                </span>
                <span
                  className={`rounded-xl p-2.5 ${colorClasses[card.color]}`}
                >
                  <Icon className="h-5 w-5" />
                </span>
              </div>
              <p className="mt-4 break-words text-2xl font-extrabold text-slate-900">
                {card.value}
              </p>
              <p className="mt-1 text-xs text-slate-500">{card.description}</p>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-500">
            {tr("Transactions la xaqiijiyey", "Verified transactions")}
          </p>
          <p className="mt-2 text-3xl font-extrabold text-emerald-700">
            {transactionStats.verified || 0}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-500">
            {tr("Kuwa sugaya", "Pending transactions")}
          </p>
          <p className="mt-2 text-3xl font-extrabold text-amber-600">
            {transactionStats.pending || 0}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-500">
            {tr("Hantida la ansixiyey", "Approved properties")}
          </p>
          <p className="mt-2 text-3xl font-extrabold text-slate-900">
            {properties.totalCount || 0}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="font-bold text-slate-900">
            {tr("Dakhliga bil kasta", "Monthly platform revenue")}
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            {tr(
              "Dakhliga guud ee la xaqiijiyey",
              "Verified gross platform revenue",
            )}
          </p>
          <div className="mt-5 h-72">
            {monthlyChartData.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthlyChartData}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(value) => money(value)} />
                  <Bar
                    dataKey="revenue"
                    name={tr("Dakhliga", "Revenue")}
                    fill="#047857"
                    radius={[7, 7, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-slate-400">
                {tr(
                  "Weli xog jaantus ma jirto.",
                  "No chart data available yet.",
                )}
              </div>
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="font-bold text-slate-900">
            {tr("Kala qaybinta dakhliga", "Revenue breakdown")}
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            {tr(
              "Komishan, subscription iyo adeeg",
              "Commission, subscription and service fees",
            )}
          </p>
          <div className="mt-5 h-72">
            {breakdownData.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={breakdownData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    outerRadius={90}
                    label
                  >
                    {breakdownData.map((item, index) => (
                      <Cell
                        key={item.name}
                        fill={CHART_COLORS[index % CHART_COLORS.length]}
                      />
                    ))}
                  </Pie>
                  <Tooltip formatter={(value) => money(value)} />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-slate-400">
                {tr(
                  "Weli xog jaantus ma jirto.",
                  "No chart data available yet.",
                )}
              </div>
            )}
          </div>
        </section>
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-5 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h3 className="font-bold text-slate-900">
              {tr(
                "Dulmarka hantida iyo qiimaheeda",
                "Property financial overview",
              )}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              {tr(
                "Qiimayaashani waa asking prices, mana aha lacag la xaqiijiyey.",
                "These are asking prices, not confirmed payments.",
              )}
            </p>
          </div>
          <span className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
            {tr("Ma aha dakhli", "Not revenue")}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {[
            ["available", tr("La heli karo", "Available")],
            ["rented", tr("La kireeyey", "Rented")],
            ["sold", tr("La iibiyey", "Sold")],
          ].map(([key, label]) => (
            <div key={key} className="rounded-xl bg-slate-50 p-4">
              <p className="text-sm font-semibold text-slate-600">{label}</p>
              <p className="mt-2 text-2xl font-extrabold text-slate-900">
                {properties[key]?.count || 0}
              </p>
              <p className="mt-1 text-sm font-semibold text-emerald-700">
                {money(properties[key]?.askingValue)}
              </p>
              <p className="text-xs text-slate-500">
                {tr("Wadarta asking price", "Total asking value")}
              </p>
            </div>
          ))}
        </div>

        <div className="mt-4 rounded-xl border border-slate-200 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold text-slate-600">
              {tr("Wadarta qiimaha la dalbaday", "Total property asking value")}
            </span>
            <span className="text-xl font-extrabold text-slate-900">
              {money(properties.totalAskingValue)}
            </span>
          </div>
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col justify-between gap-3 border-b border-slate-200 p-5 lg:flex-row lg:items-center">
          <div>
            <h3 className="font-bold text-slate-900">
              {tr("Diiwaanka Transactions-ka", "Transaction ledger")}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              {pagination.total || 0} {tr("transaction", "transactions")}
            </p>
          </div>
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <ArrowDownToLine className="h-4 w-4" />
            {tr("Soo dejiso CSV", "Export CSV")}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 border-b border-slate-100 p-4 md:grid-cols-2 xl:grid-cols-5">
          <div className="relative xl:col-span-2">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={filters.search}
              onChange={(event) => updateFilter("search", event.target.value)}
              placeholder={tr("Raadi transaction...", "Search transactions...")}
              className="w-full rounded-lg border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-emerald-500"
            />
          </div>

          <select
            value={filters.type}
            onChange={(event) => updateFilter("type", event.target.value)}
            className="rounded-lg border border-slate-200 px-3 py-2.5 text-sm"
          >
            <option value="">{tr("Dhammaan noocyada", "All types")}</option>
            {TRANSACTION_TYPES.map((type) => (
              <option key={type} value={type}>
                {TYPE_LABELS[type][isEnglish ? 1 : 0]}
              </option>
            ))}
          </select>

          <select
            value={filters.status}
            onChange={(event) => updateFilter("status", event.target.value)}
            className="rounded-lg border border-slate-200 px-3 py-2.5 text-sm"
          >
            <option value="">{tr("Dhammaan xaaladaha", "All statuses")}</option>
            <option value="pending">{tr("Sugaya", "Pending")}</option>
            <option value="verified">{tr("La xaqiijiyey", "Verified")}</option>
            <option value="rejected">{tr("La diiday", "Rejected")}</option>
          </select>

          <button
            type="button"
            onClick={applyTransactionFilters}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
          >
            <Filter className="h-4 w-4" />
            {tr("Shaandhee", "Filter")}
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[950px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-5 py-4">{tr("Taariikh", "Date")}</th>
                <th className="px-5 py-4">{tr("Nooca", "Type")}</th>
                <th className="px-5 py-4">{tr("Faahfaahin", "Description")}</th>
                <th className="px-5 py-4">{tr("Qadarka", "Amount")}</th>
                <th className="px-5 py-4">{tr("Xaalad", "Status")}</th>
                <th className="px-5 py-4">{tr("Maamul", "Actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleTransactions.map((transaction) => (
                <tr key={transaction._id} className="hover:bg-slate-50">
                  <td className="whitespace-nowrap px-5 py-4 text-slate-600">
                    {dateLabel(transaction.paymentDate, language)}
                  </td>
                  <td className="px-5 py-4 font-semibold text-slate-700">
                    {TYPE_LABELS[transaction.type]?.[isEnglish ? 1 : 0] ||
                      transaction.type}
                  </td>
                  <td className="max-w-xs px-5 py-4">
                    <p className="truncate font-medium text-slate-800">
                      {transaction.description}
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      {transaction.reference || transaction._id}
                    </p>
                  </td>
                  <td className="whitespace-nowrap px-5 py-4 font-bold text-slate-900">
                    {money(transaction.amount)}
                  </td>
                  <td className="px-5 py-4">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${
                        transaction.status === "verified"
                          ? "bg-emerald-50 text-emerald-700"
                          : transaction.status === "rejected"
                            ? "bg-red-50 text-red-700"
                            : "bg-amber-50 text-amber-700"
                      }`}
                    >
                      {transaction.status === "verified" ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : transaction.status === "rejected" ? (
                        <XCircle className="h-3.5 w-3.5" />
                      ) : (
                        <Clock3 className="h-3.5 w-3.5" />
                      )}
                      {transaction.status === "verified"
                        ? tr("La xaqiijiyey", "Verified")
                        : transaction.status === "rejected"
                          ? tr("La diiday", "Rejected")
                          : tr("Sugaya", "Pending")}
                    </span>
                  </td>
                  <td className="px-5 py-4">
                    {transaction.status === "pending" ? (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={processingId === transaction._id}
                          onClick={() => verifyTransaction(transaction)}
                          className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          {tr("Xaqiiji", "Verify")}
                        </button>
                        <button
                          type="button"
                          disabled={processingId === transaction._id}
                          onClick={() => {
                            setRejectTarget(transaction);
                            setRejectReason("");
                            setRejectError("");
                          }}
                          className="rounded-lg border border-red-200 px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-50 disabled:opacity-50"
                        >
                          {tr("Diid", "Reject")}
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))}

              {visibleTransactions.length === 0 && (
                <tr>
                  <td
                    colSpan="6"
                    className="px-5 py-12 text-center text-slate-400"
                  >
                    {tr(
                      "Wax transaction ah lama helin.",
                      "No transactions found.",
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-col justify-between gap-3 border-t border-slate-200 p-4 sm:flex-row sm:items-center">
          <p className="text-xs text-slate-500">
            {tr("Bogga", "Page")} {pagination.page || 1} /{" "}
            {pagination.totalPages || 1}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={(pagination.page || 1) <= 1}
              onClick={() => loadTransactions(pagination.page - 1)}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 disabled:opacity-40"
              aria-label={tr("Bogga hore", "Previous page")}
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={(pagination.page || 1) >= (pagination.totalPages || 1)}
              onClick={() => loadTransactions(pagination.page + 1)}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 disabled:opacity-40"
              aria-label={tr("Bogga xiga", "Next page")}
            >
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>

      {showForm && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-slate-950/60 p-4">
          <div className="my-auto w-full max-w-2xl rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 p-5">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  {tr(
                    "Diiwaangeli transaction cusub",
                    "Record new transaction",
                  )}
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  {tr(
                    "Transaction-ku wuxuu ku bilaabanayaa sugitaan.",
                    "New transactions start as pending.",
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded-lg p-2 text-slate-400 hover:bg-slate-100"
                aria-label={tr("Xir", "Close")}
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={submitTransaction} className="space-y-4 p-5">
              {formError && (
                <p
                  role="alert"
                  className="rounded-lg bg-red-50 p-3 text-sm text-red-700"
                >
                  {renderMessage(formError)}
                </p>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="text-sm font-semibold text-slate-700">
                  {tr("Nooca transaction-ka", "Transaction type")}
                  <select
                    required
                    value={form.type}
                    onChange={(event) => updateForm("type", event.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 font-normal"
                  >
                    {TRANSACTION_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {TYPE_LABELS[type][isEnglish ? 1 : 0]}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="text-sm font-semibold text-slate-700">
                  {tr("Qadarka (USD)", "Amount (USD)")}
                  <input
                    required
                    type="number"
                    min="0.01"
                    max="100000000000"
                    step="0.01"
                    value={form.amount}
                    onChange={(event) =>
                      updateForm("amount", event.target.value)
                    }
                    placeholder="0.00"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 font-normal"
                  />
                </label>

                <label className="text-sm font-semibold text-slate-700">
                  {tr("Taariikhda lacag bixinta", "Payment date")}
                  <input
                    required
                    type="date"
                    value={form.paymentDate}
                    onChange={(event) =>
                      updateForm("paymentDate", event.target.value)
                    }
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 font-normal"
                  />
                </label>

                <label className="text-sm font-semibold text-slate-700">
                  {tr("Tixraac (optional)", "Reference (optional)")}
                  <input
                    maxLength="120"
                    value={form.reference}
                    onChange={(event) =>
                      updateForm("reference", event.target.value)
                    }
                    placeholder={tr("Tixraac / lambarka rasiidhka", "Receipt / reference number")}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 font-normal"
                  />
                </label>

                <label className="text-sm font-semibold text-slate-700">
                  {tr("Aqoonsiga bixiyaha (fadlan)", "Payer ID (optional)")}
                  <input
                    value={form.payer}
                    onChange={(event) =>
                      updateForm("payer", event.target.value)
                    }
                    placeholder={tr("Aqoonsiga isticmaale", "User ID")}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 font-normal"
                  />
                </label>

                <label className="text-sm font-semibold text-slate-700">
                  {tr("Aqoonsiga qaataha (fadlan)", "Payee ID (optional)")}
                  <input
                    value={form.payee}
                    onChange={(event) =>
                      updateForm("payee", event.target.value)
                    }
                    placeholder={tr("Aqoonsiga isticmaale", "User ID")}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 font-normal"
                  />
                </label>

                <label className="text-sm font-semibold text-slate-700">
                  {tr("Aqoonsiga hantida (fadlan)", "Property ID (optional)")}
                  <input
                    value={form.property}
                    onChange={(event) =>
                      updateForm("property", event.target.value)
                    }
                    placeholder={tr("Aqoonsiga hantida", "Property ID")}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 font-normal"
                  />
                </label>

                {form.type === "refund" && (
                  <label className="text-sm font-semibold text-slate-700">
                    {tr("Aqoonsiga transaction-ka asalka ah", "Original transaction ID")}
                    <input
                      required
                      value={form.originalTransaction}
                      onChange={(event) =>
                        updateForm("originalTransaction", event.target.value)
                      }
                      placeholder={tr("Aqoonsiga transaction-ka la xaqiijiyey", "Verified revenue transaction ID")}
                      className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 font-normal"
                    />
                  </label>
                )}
              </div>

              <label className="block text-sm font-semibold text-slate-700">
                {tr("Sharaxaad", "Description")}
                <textarea
                  required
                  minLength="3"
                  maxLength="1000"
                  rows="3"
                  value={form.description}
                  onChange={(event) =>
                    updateForm("description", event.target.value)
                  }
                  placeholder={tr(
                    "Faahfaahinta transaction-ka...",
                    "Transaction details...",
                  )}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 font-normal"
                />
              </label>

              <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600"
                >
                  {tr("Ka noqo", "Cancel")}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {submitting && <RefreshCw className="h-4 w-4 animate-spin" />}
                  {tr("Diiwaangeli", "Record transaction")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {verifyTarget && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setVerifyTarget(null);
          }}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="verify-transaction-title"
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
          >
            <h3 id="verify-transaction-title" className="text-lg font-bold text-slate-900">
              {tr("Xaqiiji transaction-kan", "Verify this transaction")}
            </h3>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              {tr(
                "Ma hubtaa inaad xaqiijinayso transaction-kan?",
                "Are you sure you want to verify this transaction?",
              )}
            </p>
            <p className="mt-2 text-sm text-slate-500">{verifyTarget.description}</p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setVerifyTarget(null)}
                className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600"
              >
                {tr("Ka noqo", "Cancel")}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = verifyTarget;
                  setVerifyTarget(null);
                  await performVerifyTransaction(target);
                }}
                className="rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
              >
                {tr("Xaqiiji", "Confirm")}
              </button>
            </div>
          </div>
        </div>
      )}

      {rejectTarget && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={rejectTransaction}
            className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  {tr("Diid transaction-ka", "Reject transaction")}
                </h3>
                <p className="mt-1 text-sm text-slate-500">
                  {rejectTarget.description}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="rounded-lg p-2 text-slate-400 hover:bg-slate-100"
                aria-label={tr("Xir", "Close")}
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {rejectError && (
              <p
                role="alert"
                className="rounded-lg bg-red-50 p-3 text-sm text-red-700"
              >
                {renderMessage(rejectError)}
              </p>
            )}

            <label className="block text-sm font-semibold text-slate-700">
              {tr("Sababta diidmada", "Rejection reason")}
              <textarea
                required
                minLength="3"
                maxLength="1000"
                rows="4"
                value={rejectReason}
                onChange={(event) => setRejectReason(event.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-200 p-3 font-normal"
                placeholder={tr("Sharax sababta...", "Explain the reason...")}
              />
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600"
              >
                {tr("Ka noqo", "Cancel")}
              </button>
              <button
                type="submit"
                disabled={Boolean(processingId)}
                className="rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {tr("Xaqiiji diidmada", "Confirm rejection")}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
