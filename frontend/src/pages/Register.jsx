import { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import API from "../api/axios";
import { useAuth } from "../context/useAuth";
import { useLanguage } from "../context/useLanguage";
import { User, Mail, Phone, Lock, AlertCircle, UserPlus } from "lucide-react";

export default function Register() {
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    phone: "",
    password: "",
    role: "user",
  });

  const [fieldErrors, setFieldErrors] = useState({});
  const [serverError, setServerError] = useState("");
  const [loading, setLoading] = useState(false);

  const { login } = useAuth();
  const { t } = useLanguage();
  const navigate = useNavigate();

  const validate = () => {
    const errors = {};
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!formData.name.trim() || formData.name.trim().length < 3) {
      errors.name = t("register.nameRequired");
    } else if (formData.name.trim().length > 80) {
      errors.name = t("register.nameMax");
    }

    if (!formData.email.trim() || !emailRegex.test(formData.email.trim())) {
      errors.email = t("register.emailInvalid");
    }

    if (
      !formData.phone.trim() ||
      formData.phone.replace(/\D/g, "").length < 7 ||
      formData.phone.length > 20
    ) {
      errors.phone = t("register.phoneInvalid");
    }

    if (!formData.password || formData.password.length < 8) {
      errors.password = t("register.passwordMin");
    } else if (formData.password.length > 128) {
      errors.password = t("register.passwordMax");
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
      const { data } = await API.post("/auth/register", {
        ...formData,
        name: formData.name.trim(),
        email: formData.email.trim().toLowerCase(),
        phone: formData.phone.trim(),
      });

      login(data);
      navigate(data.role === "agent" ? "/agent" : "/");
    } catch (error) {
      setServerError(error.response?.data?.message || t("register.failed"));
    } finally {
      setLoading(false);
    }
  };

  const updateField = (field, value) => {
    setFormData((previous) => ({ ...previous, [field]: value }));

    if (fieldErrors[field]) {
      setFieldErrors((previous) => ({ ...previous, [field]: null }));
    }
  };

  const inputClass = (field) =>
    `w-full rounded-xl border py-2.5 pl-10 pr-4 text-sm outline-none ${
      fieldErrors[field]
        ? "border-red-500 bg-red-50/30"
        : "border-slate-300 focus:border-emerald-600"
    }`;

  const renderError = (field) =>
    fieldErrors[field] ? (
      <p className="mt-1 flex items-center gap-1 text-xs text-red-600">
        <AlertCircle className="h-3.5 w-3.5" />
        {fieldErrors[field]}
      </p>
    ) : null;

  return (
    <div className="mx-auto mt-10 max-w-md px-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
            <UserPlus className="h-6 w-6" />
          </div>

          <h2 className="text-2xl font-extrabold text-slate-900">
            {t("register.title")}
          </h2>

          <p className="mt-1 text-sm text-slate-500">
            {t("register.description")}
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
              {t("register.name")}
            </label>

            <div className="relative">
              <User className="absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                placeholder="Abdikadir Ali"
                value={formData.name}
                maxLength={80}
                autoComplete="name"
                onChange={(event) => updateField("name", event.target.value)}
                className={inputClass("name")}
              />
            </div>
            {renderError("name")}
          </div>

          <div>
            <label className="mb-1 block text-sm font-semibold text-slate-700">
              {t("register.email")}
            </label>

            <div className="relative">
              <Mail className="absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
              <input
                type="email"
                placeholder="example@gmail.com"
                value={formData.email}
                autoComplete="email"
                maxLength={254}
                onChange={(event) => updateField("email", event.target.value)}
                className={inputClass("email")}
              />
            </div>
            {renderError("email")}
          </div>

          <div>
            <label className="mb-1 block text-sm font-semibold text-slate-700">
              {t("register.phone")}
            </label>

            <div className="relative">
              <Phone className="absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
              <input
                type="tel"
                placeholder="0634000000"
                value={formData.phone}
                autoComplete="tel"
                maxLength={20}
                onChange={(event) => updateField("phone", event.target.value)}
                className={inputClass("phone")}
              />
            </div>
            {renderError("phone")}
          </div>

          <div>
            <label className="mb-1 block text-sm font-semibold text-slate-700">
              {t("register.password")}
            </label>

            <div className="relative">
              <Lock className="absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
              <input
                type="password"
                placeholder={t("register.passwordPlaceholder")}
                value={formData.password}
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                onChange={(event) =>
                  updateField("password", event.target.value)
                }
                className={inputClass("password")}
              />
            </div>
            {renderError("password")}
          </div>

          <div>
            <label className="mb-1 block text-sm font-semibold text-slate-700">
              {t("register.role")}
            </label>

            <select
              value={formData.role}
              onChange={(event) => updateField("role", event.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white p-2.5 text-sm outline-none focus:border-emerald-600"
            >
              <option value="user">{t("register.customer")}</option>
              <option value="agent">{t("register.agent")}</option>
            </select>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-emerald-700 py-3 font-bold text-white shadow-sm transition hover:bg-emerald-800 disabled:bg-slate-400"
          >
            {loading ? t("register.submitting") : t("register.submit")}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-600">
          {t("register.haveAccount")}{" "}
          <Link
            to="/login"
            className="font-bold text-emerald-700 hover:underline"
          >
            {t("register.login")}
          </Link>
        </p>
      </div>
    </div>
  );
}
