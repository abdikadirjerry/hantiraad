import { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import API from "../api/axios";
import { useAuth } from "../context/AuthContext";
import { Mail, Lock, AlertCircle, LogIn } from "lucide-react";

export default function Login() {
  const [formData, setFormData] = useState({ email: "", password: "" });
  const [fieldErrors, setFieldErrors] = useState({});
  const [serverError, setServerError] = useState("");
  const [loading, setLoading] = useState(false);

  const { login } = useAuth();
  const navigate = useNavigate();

  const validate = () => {
    const errors = {};
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!formData.email.trim()) {
      errors.email = "Fadlan gali email-kaaga.";
    } else if (!emailRegex.test(formData.email)) {
      errors.email = "Qaabka email-ku ma saxna (tusaale: magac@gmail.com).";
    }

    if (!formData.password) {
      errors.password = "Fadlan gali password-kaaga.";
    } else if (formData.password.length < 6) {
      errors.password =
        "Password-ku waa inuu ka koobnaadaa ugu yaraan 6 xaraf.";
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
      const { data } = await API.post("/auth/login", formData);
      login(data);
      if (data.role === "admin") navigate("/admin");
      else if (data.role === "agent") navigate("/agent");
      else navigate("/");
    } catch (err) {
      setServerError(
        err.response?.data?.message ||
          "Email-ka ama Password-ka aad galisay waa khalad.",
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto mt-14 px-4">
      <div className="bg-white p-8 rounded-2xl shadow-sm border border-slate-200">
        <div className="text-center mb-6">
          <div className="w-12 h-12 bg-emerald-100 text-emerald-700 rounded-xl flex items-center justify-center mx-auto mb-3">
            <LogIn className="w-6 h-6" />
          </div>
          <h2 className="text-2xl font-extrabold text-slate-900">
            Ku Soo Dhawoow Hantiraad
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Gali xogtaada si aad u maamusho akoonkaaga
          </p>
        </div>

        {serverError && (
          <div className="bg-red-50 border border-red-200 text-red-700 p-3 rounded-xl text-sm mb-5 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{serverError}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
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
                onChange={(e) => {
                  setFormData({ ...formData, email: e.target.value });
                  if (fieldErrors.email)
                    setFieldErrors({ ...fieldErrors, email: null });
                }}
                className={`w-full border rounded-xl pl-10 pr-4 py-2.5 text-sm outline-none transition ${
                  fieldErrors.email
                    ? "border-red-500 bg-red-50/30"
                    : "border-slate-300 focus:border-emerald-600"
                }`}
              />
            </div>
            {fieldErrors.email && (
              <p className="text-red-600 text-xs mt-1 flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5" /> {fieldErrors.email}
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
                placeholder="••••••••"
                value={formData.password}
                onChange={(e) => {
                  setFormData({ ...formData, password: e.target.value });
                  if (fieldErrors.password)
                    setFieldErrors({ ...fieldErrors, password: null });
                }}
                className={`w-full border rounded-xl pl-10 pr-4 py-2.5 text-sm outline-none transition ${
                  fieldErrors.password
                    ? "border-red-500 bg-red-50/30"
                    : "border-slate-300 focus:border-emerald-600"
                }`}
              />
            </div>
            {fieldErrors.password && (
              <p className="text-red-600 text-xs mt-1 flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5" /> {fieldErrors.password}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-emerald-700 hover:bg-emerald-800 text-white font-bold py-3 rounded-xl shadow-sm transition disabled:bg-slate-400"
          >
            {loading ? "Waa la hubinayaa..." : "Soo Gal"}
          </button>
        </form>

        <p className="text-center text-sm text-slate-600 mt-6">
          Akoon cusub ma u baahan tahay?{" "}
          <Link
            to="/register"
            className="text-emerald-700 font-bold hover:underline"
          >
            Is-diiwaangeli hadda
          </Link>
        </p>
      </div>
    </div>
  );
}
