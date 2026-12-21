import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  User,
  Mail,
  Phone,
  Lock,
  Save,
  ShieldCheck,
  AlertCircle,
  CheckCircle,
  Loader2,
  KeyRound,
} from "lucide-react";

import API from "../api/axios";
import { useAuth } from "../context/useAuth";

export default function Profile() {
  const { updateUser, logout } = useAuth();
  const navigate = useNavigate();

  const [profile, setProfile] = useState({
    name: "",
    email: "",
    phone: "",
    role: "",
  });

  const [profileLoading, setProfileLoading] = useState(true);
  const [profileSaving, setProfileSaving] = useState(false);
  const [passwordSaving, setPasswordSaving] = useState(false);

  const [profileError, setProfileError] = useState("");
  const [profileSuccess, setProfileSuccess] = useState("");

  const [passwordError, setPasswordError] = useState("");
  const [passwordSuccess, setPasswordSuccess] = useState("");

  const [passwordData, setPasswordData] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });

  useEffect(() => {
    let isMounted = true;

    const loadProfile = async () => {
      try {
        const { data } = await API.get("/auth/me");

        if (isMounted) {
          setProfile({
            name: data.name || "",
            email: data.email || "",
            phone: data.phone || "",
            role: data.role || "",
          });
        }
      } catch (error) {
        if (isMounted) {
          const message =
            error.response?.data?.message ||
            "Profile-ka lama soo akhrin karin.";

          setProfileError(message);
        }
      } finally {
        if (isMounted) {
          setProfileLoading(false);
        }
      }
    };

    loadProfile();

    return () => {
      isMounted = false;
    };
  }, []);

  const handleProfileChange = (event) => {
    const { name, value } = event.target;

    setProfile((current) => ({
      ...current,
      [name]: value,
    }));

    setProfileError("");
    setProfileSuccess("");
  };

  const handleProfileSubmit = async (event) => {
    event.preventDefault();

    setProfileError("");
    setProfileSuccess("");

    const name = profile.name.trim();
    const phone = profile.phone.trim();

    if (name.length < 3 || name.length > 80) {
      setProfileError("Magacu waa inuu u dhexeeyaa 3 ilaa 80 xaraf.");
      return;
    }

    if (!phone || phone.replace(/\D/g, "").length < 7 || phone.length > 20) {
      setProfileError("Fadlan geli telefoon sax ah.");
      return;
    }

    setProfileSaving(true);

    try {
      const { data } = await API.put("/auth/me", {
        name,
        phone,
      });

      updateUser(data.user);

      setProfile((current) => ({
        ...current,
        name: data.user.name,
        phone: data.user.phone,
      }));

      setProfileSuccess(data.message || "Profile-ka waa la cusboonaysiiyey.");
    } catch (error) {
      setProfileError(
        error.response?.data?.message || "Profile-ka lama cusboonaysiin karin.",
      );
    } finally {
      setProfileSaving(false);
    }
  };

  const handlePasswordChange = (event) => {
    const { name, value } = event.target;

    setPasswordData((current) => ({
      ...current,
      [name]: value,
    }));

    setPasswordError("");
    setPasswordSuccess("");
  };

  const handlePasswordSubmit = async (event) => {
    event.preventDefault();

    setPasswordError("");
    setPasswordSuccess("");

    if (!passwordData.currentPassword) {
      setPasswordError("Geli password-kaaga hadda.");
      return;
    }

    if (
      passwordData.newPassword.length < 8 ||
      passwordData.newPassword.length > 128
    ) {
      setPasswordError("Password-ka cusub waa inuu ahaadaa 8 ilaa 128 xaraf.");
      return;
    }

    if (passwordData.newPassword !== passwordData.confirmPassword) {
      setPasswordError("Password-yada cusub isma laha.");
      return;
    }

    if (passwordData.currentPassword === passwordData.newPassword) {
      setPasswordError("Password-ka cusub waa inuu ka duwanaadaa kii hore.");
      return;
    }

    setPasswordSaving(true);

    try {
      const { data } = await API.patch("/auth/me/password", {
        currentPassword: passwordData.currentPassword,
        newPassword: passwordData.newPassword,
      });

      setPasswordSuccess(
        data.message || "Password-ka waa la beddelay. Fadlan dib u soo gal.",
      );

      setPasswordData({
        currentPassword: "",
        newPassword: "",
        confirmPassword: "",
      });

      // Backend-ku wuxuu invalid-gareeyey token-kii hore.
      logout();
      navigate("/login", {
        replace: true,
        state: {
          message:
            "Password-ka waa la beddelay. Fadlan ku soo gal password-ka cusub.",
        },
      });
    } catch (error) {
      setPasswordError(
        error.response?.data?.message || "Password-ka lama beddeli karin.",
      );
    } finally {
      setPasswordSaving(false);
    }
  };

  const roleLabels = {
    user: "Macmiil",
    agent: "Dilaal / Iibiye",
    admin: "Maamule",
  };

  if (profileLoading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <div className="flex items-center gap-3 text-emerald-700">
          <Loader2 className="w-6 h-6 animate-spin" />
          <span className="font-medium">
            Profile-ka waa la soo akhrinayaa...
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 py-10">
      <div className="mb-8">
        <p className="text-sm font-semibold text-emerald-700 mb-2">
          ACCOUNT SETTINGS
        </p>
        <h1 className="text-3xl font-extrabold text-slate-900">
          Profile-kayga
        </h1>
        <p className="text-slate-500 mt-2">
          Maamul xogtaada gaarka ah iyo amniga akoonkaaga.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <aside className="bg-white border border-slate-200 rounded-2xl p-6 h-fit shadow-sm">
          <div className="w-20 h-20 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center text-3xl font-bold mb-4">
            {profile.name.charAt(0).toUpperCase()}
          </div>

          <h2 className="text-xl font-bold text-slate-900 break-words">
            {profile.name}
          </h2>

          <p className="text-sm text-slate-500 mt-1 break-all">
            {profile.email}
          </p>

          <div className="mt-5 flex items-center gap-2 rounded-xl bg-emerald-50 text-emerald-800 px-3 py-2 text-sm font-semibold">
            <ShieldCheck className="w-4 h-4" />
            {roleLabels[profile.role] || profile.role}
          </div>

          <p className="text-xs text-slate-400 mt-5">
            Akoonkaaga iyo doorkaaga waxaa maamula Hantiraad.
          </p>
        </aside>

        <div className="lg:col-span-2 space-y-6">
          <section className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm">
            <div className="flex items-center gap-3 mb-6">
              <div className="w-11 h-11 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
                <User className="w-5 h-5" />
              </div>

              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  Xogta Profile-ka
                </h2>
                <p className="text-sm text-slate-500">
                  Cusboonaysii magacaaga iyo telefoonkaaga.
                </p>
              </div>
            </div>

            {profileError && (
              <div className="mb-5 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                <AlertCircle className="w-5 h-5 shrink-0" />
                {profileError}
              </div>
            )}

            {profileSuccess && (
              <div className="mb-5 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">
                <CheckCircle className="w-5 h-5 shrink-0" />
                {profileSuccess}
              </div>
            )}

            <form onSubmit={handleProfileSubmit} className="space-y-5">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-2">
                  Magaca oo buuxa
                </label>

                <div className="relative">
                  <User className="absolute left-3 top-3.5 w-4 h-4 text-slate-400" />
                  <input
                    type="text"
                    name="name"
                    value={profile.name}
                    onChange={handleProfileChange}
                    maxLength={80}
                    autoComplete="name"
                    required
                    className="w-full rounded-xl border border-slate-300 pl-10 pr-4 py-3 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-2">
                  Email-ka
                </label>

                <div className="relative">
                  <Mail className="absolute left-3 top-3.5 w-4 h-4 text-slate-400" />
                  <input
                    type="email"
                    value={profile.email}
                    readOnly
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-4 py-3 text-sm text-slate-500 cursor-not-allowed"
                  />
                </div>

                <p className="text-xs text-slate-400 mt-2">
                  Email-ka lagama beddeli karo qaybtaan.
                </p>
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-2">
                  Lambarka telefoonka
                </label>

                <div className="relative">
                  <Phone className="absolute left-3 top-3.5 w-4 h-4 text-slate-400" />
                  <input
                    type="tel"
                    name="phone"
                    value={profile.phone}
                    onChange={handleProfileChange}
                    maxLength={20}
                    autoComplete="tel"
                    required
                    className="w-full rounded-xl border border-slate-300 pl-10 pr-4 py-3 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={profileSaving}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-400 text-white px-6 py-3 text-sm font-bold transition"
              >
                {profileSaving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                {profileSaving ? "Waa la kaydinayaa..." : "Kaydi isbeddellada"}
              </button>
            </form>
          </section>

          <section className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm">
            <div className="flex items-center gap-3 mb-6">
              <div className="w-11 h-11 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
                <KeyRound className="w-5 h-5" />
              </div>

              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  Amniga Password-ka
                </h2>
                <p className="text-sm text-slate-500">
                  Beddel password-ka si aad u ilaaliso akoonkaaga.
                </p>
              </div>
            </div>

            {passwordError && (
              <div className="mb-5 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                <AlertCircle className="w-5 h-5 shrink-0" />
                {passwordError}
              </div>
            )}

            {passwordSuccess && (
              <div className="mb-5 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">
                <CheckCircle className="w-5 h-5 shrink-0" />
                {passwordSuccess}
              </div>
            )}

            <form onSubmit={handlePasswordSubmit} className="space-y-5">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-2">
                  Password-ka hadda
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-3.5 w-4 h-4 text-slate-400" />
                  <input
                    type="password"
                    name="currentPassword"
                    value={passwordData.currentPassword}
                    onChange={handlePasswordChange}
                    autoComplete="current-password"
                    required
                    className="w-full rounded-xl border border-slate-300 pl-10 pr-4 py-3 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-2">
                  Password-ka cusub
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-3.5 w-4 h-4 text-slate-400" />
                  <input
                    type="password"
                    name="newPassword"
                    value={passwordData.newPassword}
                    onChange={handlePasswordChange}
                    minLength={8}
                    maxLength={128}
                    autoComplete="new-password"
                    required
                    className="w-full rounded-xl border border-slate-300 pl-10 pr-4 py-3 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
                  />
                </div>
                <p className="text-xs text-slate-400 mt-2">
                  Waa inuu ka koobnaadaa 8 ilaa 128 xaraf.
                </p>
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-2">
                  Xaqiiji password-ka cusub
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-3.5 w-4 h-4 text-slate-400" />
                  <input
                    type="password"
                    name="confirmPassword"
                    value={passwordData.confirmPassword}
                    onChange={handlePasswordChange}
                    autoComplete="new-password"
                    required
                    className="w-full rounded-xl border border-slate-300 pl-10 pr-4 py-3 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={passwordSaving}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white px-6 py-3 text-sm font-bold transition"
              >
                {passwordSaving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Lock className="w-4 h-4" />
                )}
                {passwordSaving ? "Waa la beddelayaa..." : "Beddel password-ka"}
              </button>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}
