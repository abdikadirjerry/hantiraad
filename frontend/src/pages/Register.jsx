import { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import API from "../api/axios";
import { useAuth } from "../context/useAuth";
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
  const navigate = useNavigate();

  const validate = () => {
    const errors = {};
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!formData.name.trim() || formData.name.trim().length < 3) {
      errors.name = "Fadlan gali magacaaga oo buuxa (ugu yaraan 3 xaraf).";
    } else if (formData.name.trim().length > 80) {
      errors.name = "Magacu kama badnaan karo 80 xaraf.";
    }

    if (!formData.email.trim() || !emailRegex.test(formData.email.trim())) {
      errors.email = "Fadlan gali email sax ah.";
    }

    if (
      !formData.phone.trim() ||
      formData.phone.replace(/\D/g, "").length < 7 ||
      formData.phone.length > 20
    ) {
      errors.phone =
        "Fadlan gali lambar telefoon oo sax ah (tusaale: 0634000000).";
    }

    if (!formData.password || formData.password.length < 8) {
      errors.password =
        "Password-ku waa inuu ka koobnaadaa ugu yaraan 8 xaraf.";
    } else if (formData.password.length > 128) {
      errors.password = "Password-ku kama badnaan karo 128 xaraf.";
    }

    setFieldErrors(errors);

    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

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
    } catch (err) {
      setServerError(
        err.response?.data?.message || "Is-diiwaangelintu way fashilantay.",
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto mt-10 px-4">
      <div className="bg-white p-8 rounded-2xl shadow-sm border border-slate-200">
        <div className="text-center mb-6">
          <div className="w-12 h-12 bg-emerald-100 text-emerald-700 rounded-xl flex items-center justify-center mx-auto mb-3">
            <UserPlus className="w-6 h-6" />
          </div>

          <h2 className="text-2xl font-extrabold text-slate-900">
            Samayso Akoon Hantiraad
          </h2>

          <p className="text-sm text-slate-500 mt-1">
            Ku biir suuqa casriga ah ee guryaha iyo dhulalka
          </p>
        </div>

        {serverError && (
          <div className="bg-red-50 border border-red-200 text-red-700 p-3 rounded-xl text-sm mb-5 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{serverError}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {/* Magaca */}
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">
              Magacaaga oo buuxa
            </label>

            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />

              <input
                type="text"
                placeholder="Abdikadir Ali"
                value={formData.name}
                maxLength={80}
                autoComplete="name"
                onChange={(e) => {
                  setFormData({ ...formData, name: e.target.value });

                  if (fieldErrors.name) {
                    setFieldErrors({ ...fieldErrors, name: null });
                  }
                }}
                className={`w-full border rounded-xl pl-10 pr-4 py-2.5 text-sm outline-none ${
                  fieldErrors.name
                    ? "border-red-500 bg-red-50/30"
                    : "border-slate-300 focus:border-emerald-600"
                }`}
              />
            </div>

            {fieldErrors.name && (
              <p className="text-red-600 text-xs mt-1 flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5" />
                {fieldErrors.name}
              </p>
            )}
          </div>

          {/* Email */}
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">
              Email-ka
            </label>

            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />

              <input
                type="email"
                placeholder="tusaale@gmail.com"
                value={formData.email}
                autoComplete="email"
                maxLength={254}
                onChange={(e) => {
                  setFormData({ ...formData, email: e.target.value });

                  if (fieldErrors.email) {
                    setFieldErrors({ ...fieldErrors, email: null });
                  }
                }}
                className={`w-full border rounded-xl pl-10 pr-4 py-2.5 text-sm outline-none ${
                  fieldErrors.email
                    ? "border-red-500 bg-red-50/30"
                    : "border-slate-300 focus:border-emerald-600"
                }`}
              />
            </div>

            {fieldErrors.email && (
              <p className="text-red-600 text-xs mt-1 flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5" />
                {fieldErrors.email}
              </p>
            )}
          </div>

          {/* Phone */}
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">
              Lambarka Telefoonka (WhatsApp)
            </label>

            <div className="relative">
              <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />

              <input
                type="tel"
                placeholder="0634000000"
                value={formData.phone}
                autoComplete="tel"
                maxLength={20}
                onChange={(e) => {
                  setFormData({ ...formData, phone: e.target.value });

                  if (fieldErrors.phone) {
                    setFieldErrors({ ...fieldErrors, phone: null });
                  }
                }}
                className={`w-full border rounded-xl pl-10 pr-4 py-2.5 text-sm outline-none ${
                  fieldErrors.phone
                    ? "border-red-500 bg-red-50/30"
                    : "border-slate-300 focus:border-emerald-600"
                }`}
              />
            </div>

            {fieldErrors.phone && (
              <p className="text-red-600 text-xs mt-1 flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5" />
                {fieldErrors.phone}
              </p>
            )}
          </div>

          {/* Password */}
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">
              Password-ka
            </label>

            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />

              <input
                type="password"
                placeholder="Ugu yaraan 8 xaraf"
                value={formData.password}
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                onChange={(e) => {
                  setFormData({ ...formData, password: e.target.value });

                  if (fieldErrors.password) {
                    setFieldErrors({ ...fieldErrors, password: null });
                  }
                }}
                className={`w-full border rounded-xl pl-10 pr-4 py-2.5 text-sm outline-none ${
                  fieldErrors.password
                    ? "border-red-500 bg-red-50/30"
                    : "border-slate-300 focus:border-emerald-600"
                }`}
              />
            </div>

            {fieldErrors.password && (
              <p className="text-red-600 text-xs mt-1 flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5" />
                {fieldErrors.password}
              </p>
            )}
          </div>

          {/* Role Selection */}
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">
              Doorka aad rabto:
            </label>

            <select
              value={formData.role}
              onChange={(e) =>
                setFormData({ ...formData, role: e.target.value })
              }
              className="w-full border border-slate-300 rounded-xl p-2.5 text-sm outline-none focus:border-emerald-600 bg-white"
            >
              <option value="user">
                Macmiil (Waxaan raadinayaa guri / dhul)
              </option>

              <option value="agent">
                Dilaal / Iibiye (Waxaan soo gelinayaa guryo / dhulal)
              </option>
            </select>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-emerald-700 hover:bg-emerald-800 text-white font-bold py-3 rounded-xl shadow-sm transition disabled:bg-slate-400"
          >
            {loading ? "Waa la diiwaangelinayaa..." : "Is-diiwaangeli"}
          </button>
        </form>

        <p className="text-center text-sm text-slate-600 mt-6">
          Horay akoon ma u lahayd?{" "}
          <Link
            to="/login"
            className="text-emerald-700 font-bold hover:underline"
          >
            Soo Gal
          </Link>
        </p>
      </div>
    </div>
  );
}
