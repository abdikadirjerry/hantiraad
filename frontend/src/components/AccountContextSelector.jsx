import { useLanguage } from "../context/useLanguage";
import { getApiErrorMessage } from "../utils/localizedError.js";

export default function AccountContextSelector({
  accounts,
  selectedAccountId,
  onSelect,
  loading,
  error,
  errorKey,
}) {
  const { language, t } = useLanguage();
  const isEnglish = language === "en";
  const selectedAccount = accounts.find(
    (account) => account._id === selectedAccountId,
  );

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="grid gap-4 sm:grid-cols-[minmax(12rem,1fr)_minmax(12rem,1.5fr)] sm:items-end">
        <label className="block text-sm font-semibold text-brand-navy">
          {isEnglish ? "Account context" : "Macnaha akoonka"}
          <select
            aria-label={isEnglish ? "Account context" : "Macnaha akoonka"}
            className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm font-medium text-brand-navy outline-none focus:border-brand-gold focus:ring-2 focus:ring-brand-gold/20 disabled:bg-slate-100"
            value={selectedAccountId || ""}
            onChange={(event) => onSelect(event.target.value)}
            disabled={loading || accounts.length === 0}
          >
            {!selectedAccountId && (
              <option value="">
                {loading
                  ? isEnglish
                    ? "Loading accounts…"
                    : "Akoonnada ayaa la soo rarayaa…"
                  : isEnglish
                    ? "No active account available"
                    : "Akoon firfircoon lama hayo"}
              </option>
            )}
            {accounts.map((account) => (
              <option
                key={account._id}
                value={account._id}
                disabled={account.status !== "active"}
              >
                {account.name ||
                  (account.type === "agency"
                    ? isEnglish
                      ? "Agency"
                      : "Hay’ad"
                    : isEnglish
                      ? "Personal account"
                      : "Akoon shakhsi ah")}
                {account.status !== "active"
                  ? isEnglish
                    ? " (inactive)"
                    : " (aan firfircoonayn)"
                  : ""}
              </option>
            ))}
          </select>
        </label>

        {selectedAccount && (
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate-600">
            <span>
              <strong className="text-brand-navy">
                {isEnglish ? "Type:" : "Nooca:"}
              </strong>{" "}
              {selectedAccount.type === "agency"
                ? isEnglish
                  ? "Agency"
                  : "Hay’ad"
                : isEnglish
                  ? "Personal"
                  : "Shakhsi"}
            </span>
            <span>
              <strong className="text-brand-navy">
                {isEnglish ? "Role:" : "Doorka:"}
              </strong>{" "}
              {selectedAccount.role}
            </span>
            <span>
              <strong className="text-brand-navy">
                {isEnglish ? "Effective plan:" : "Qorshaha shaqaynaya:"}
              </strong>{" "}
              {selectedAccount.effectivePlan}
            </span>
          </div>
        )}
      </div>
      {(error || errorKey) && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {errorKey
            ? t(errorKey)
            : getApiErrorMessage(
                error,
                t,
                isEnglish
                  ? "Account access could not be loaded. Please try again."
                  : "Gelitaanka akoonka lama soo heli karin. Mar kale isku day.",
              )}
        </p>
      )}
    </section>
  );
}
