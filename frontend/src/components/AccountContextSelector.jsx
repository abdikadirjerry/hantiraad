import { useLanguage } from "../context/useLanguage";
import { getApiErrorMessage } from "../utils/localizedError.js";

const ROLE_KEYS = {
  owner: "accountContext.role_owner",
  admin: "accountContext.role_admin",
  member: "accountContext.role_member",
};

const PLAN_KEYS = {
  free: "accountContext.plan_free",
  pro: "accountContext.plan_pro",
  agency: "accountContext.plan_agency",
};

export default function AccountContextSelector({
  accounts,
  selectedAccountId,
  onSelect,
  loading,
  error,
  errorKey,
}) {
  const { t } = useLanguage();
  const selectedAccount = accounts.find(
    (account) => account._id === selectedAccountId,
  );

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="grid gap-4 sm:grid-cols-[minmax(12rem,1fr)_minmax(12rem,1.5fr)] sm:items-end">
        <label className="block text-sm font-semibold text-brand-navy">
          {t("accountContext.label")}
          <select
            aria-label={t("accountContext.label")}
            className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm font-medium text-brand-navy outline-none focus:border-brand-gold focus:ring-2 focus:ring-brand-gold/20 disabled:bg-slate-100"
            value={selectedAccountId || ""}
            onChange={(event) => onSelect(event.target.value)}
            disabled={loading || accounts.length === 0}
          >
            {!selectedAccountId && (
              <option value="">
                {loading ? t("accountContext.loading") : t("accountContext.none")}
              </option>
            )}
            {accounts.map((account) => (
              <option
                key={account._id}
                value={account._id}
                disabled={account.status !== "active"}
              >
                {account.name ||
                  t(
                    account.type === "agency"
                      ? "accountContext.agency"
                      : "accountContext.personalAccount",
                  )}
                {account.status !== "active" ? ` ${t("accountContext.inactive")}` : ""}
              </option>
            ))}
          </select>
        </label>

        {selectedAccount && (
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate-600">
            <span>
              <strong className="text-brand-navy">{t("accountContext.type")}</strong>{" "}
              {t(
                selectedAccount.type === "agency"
                  ? "accountContext.agency"
                  : "accountContext.personal",
              )}
            </span>
            <span>
              <strong className="text-brand-navy">{t("accountContext.role")}</strong>{" "}
              {ROLE_KEYS[selectedAccount.role] ? t(ROLE_KEYS[selectedAccount.role]) : "—"}
            </span>
            <span>
              <strong className="text-brand-navy">{t("accountContext.effectivePlan")}</strong>{" "}
              {PLAN_KEYS[selectedAccount.effectivePlan]
                ? t(PLAN_KEYS[selectedAccount.effectivePlan])
                : "—"}
            </span>
          </div>
        )}
      </div>
      {(error || errorKey) && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {errorKey
            ? t(errorKey)
            : getApiErrorMessage(error, t, t("accountContext.loadError"))}
        </p>
      )}
    </section>
  );
}
