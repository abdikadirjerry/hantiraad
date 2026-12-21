import { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import API from "../api/axios";
import { useAuth } from "../context/useAuth";
import { useLanguage } from "../context/useLanguage";
import { Mail, Lock, AlertCircle, LogIn } from "lucide-react";

export default function Login() {
  const [formData, setFormData] = useState({ email: "", password: "" });
  const [fieldErrors, setFieldErrors] = useState({});
  const [serverError, setServerError] = useState("");
  const [loading, setLoading] = useState(false);

  const { login } = useAuth();
  const { t } = useLanguage();
  const navigate = useNavigate();

  const validate = () => {
    const errors = {};
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!formData.email.trim()) {
      errors.email = t("login.emailRequired");
    } else if (!emailRegex.test(formData.email)) {
      errors.email = t("login.emailInvalid");
    }

    if (!formData.password) {
      errors.password = t("login.passwordRequired");
    } else if (formData.password.length < 6) {
      errors.password = t("login.passwordMin");
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setServerError("");

    if (!validate()) return;

    setLoading(true);

    try {
      const { data } = await API.post("/auth/login", formData);
      login(data);

      if (data.role === "admin") navigate("/admin");
      else if (data.role === "agent") navigate("/agent");
      else navigate("/");
    } catch (error) {
      setServerError(
        error.response?.data?.message || t("login.invalidCredentials"),
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto mt-14 max-w-md px-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
            <LogIn className="h-6 w-6" />
          </div>

          <h2 className="text-2xl font-extrabold text-slate-900">
            {t("login.title")}
          </h2>

          <p className="mt-1 text-sm text-slate-500">
            {t("login.description")}
          </p>
        </div>

        {serverError && (
          <div
            role="alert"
            className="mb-5 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{serverError}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div>
            <label className="mb-1 block text-sm font-semibold text-slate-700">
              {t("login.email")}
            </label>

            <div className="relative">
              <Mail className="absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />

              <input
                type="email"
                autoComplete="email"
                placeholder="example@gmail.com"
                value={formData.email}
                onChange={(event) => {
                  setFormData({ ...formData, email: event.target.value });
                  if (fieldErrors.email) {
                    setFieldErrors({ ...fieldErrors, email: null });
                  }
                }}
                className={`w-full rounded-xl border py-2.5 pl-10 pr-4 text-sm outline-none transition ${
                  fieldErrors.email
                    ? "border-red-500 bg-red-50/30"
                    : "border-slate-300 focus:border-emerald-600"
                }`}
              />
            </div>

            {fieldErrors.email && (
              <p className="mt-1 flex items-center gap-1 text-xs text-red-600">
                <AlertCircle className="h-3.5 w-3.5" />
                {fieldErrors.email}
              </p>
            )}
          </div>

          <div>
            <label className="mb-1 block text-sm font-semibold text-slate-700">
              {t("login.password")}
            </label>

            <div className="relative">
              <Lock className="absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />

              <input
                type="password"
                autoComplete="current-password"
                placeholder="••••••••"
                value={formData.password}
                onChange={(event) => {
                  setFormData({ ...formData, password: event.target.value });
                  if (fieldErrors.password) {
                    setFieldErrors({ ...fieldErrors, password: null });
                  }
                }}
                className={`w-full rounded-xl border py-2.5 pl-10 pr-4 text-sm outline-none transition ${
                  fieldErrors.password
                    ? "border-red-500 bg-red-50/30"
                    : "border-slate-300 focus:border-emerald-600"
                }`}
              />
            </div>

            {fieldErrors.password && (
              <p className="mt-1 flex items-center gap-1 text-xs text-red-600">
                <AlertCircle className="h-3.5 w-3.5" />
                {fieldErrors.password}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-emerald-700 py-3 font-bold text-white shadow-sm transition hover:bg-emerald-800 disabled:bg-slate-400"
          >
            {loading ? t("login.checking") : t("login.submit")}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-600">
          {t("login.noAccount")}{" "}
          <Link
            to="/register"
            className="font-bold text-emerald-700 hover:underline"
          >
            {t("login.register")}
          </Link>
        </p>
      </div>
    </div>
  );
}
