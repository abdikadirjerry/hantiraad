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
import { useLanguage } from "../context/useLanguage";

const translate = (language, somali, english) =>
  language === "en" ? english : somali;

export default function Profile() {
  const { updateUser, logout } = useAuth();
  const { language } = useLanguage();
  const navigate = useNavigate();

  const tr = (somali, english) => translate(language, somali, english);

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
          setProfileError(
            error.response?.data?.message ||
              translate(
                language,
                "Profile-ka lama soo akhrin karin.",
                "Unable to load your profile.",
              ),
          );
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
  }, [language]);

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
      setProfileError(
        tr(
          "Magacu waa inuu u dhexeeyaa 3 ilaa 80 xaraf.",
          "Name must be between 3 and 80 characters.",
        ),
      );
      return;
    }

    if (!phone || phone.replace(/\D/g, "").length < 7 || phone.length > 20) {
      setProfileError(
        tr(
          "Fadlan geli telefoon sax ah.",
          "Please enter a valid phone number.",
        ),
      );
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

      setProfileSuccess(
        data.message ||
          tr(
            "Profile-ka waa la cusboonaysiiyey.",
            "Your profile has been updated.",
          ),
      );
    } catch (error) {
      setProfileError(
        error.response?.data?.message ||
          tr(
            "Profile-ka lama cusboonaysiin karin.",
            "Unable to update your profile.",
          ),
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
      setPasswordError(
        tr("Geli password-kaaga hadda.", "Enter your current password."),
      );
      return;
    }

    if (
      passwordData.newPassword.length < 8 ||
      passwordData.newPassword.length > 128
    ) {
      setPasswordError(
        tr(
          "Password-ka cusub waa inuu ahaadaa 8 ilaa 128 xaraf.",
          "The new password must be between 8 and 128 characters.",
        ),
      );
      return;
    }

    if (passwordData.newPassword !== passwordData.confirmPassword) {
      setPasswordError(
        tr("Password-yada cusub isma laha.", "The new passwords do not match."),
      );
      return;
    }

    if (passwordData.currentPassword === passwordData.newPassword) {
      setPasswordError(
        tr(
          "Password-ka cusub waa inuu ka duwanaadaa kii hore.",
          "The new password must be different from the current password.",
        ),
      );
      return;
    }

    setPasswordSaving(true);

    try {
      const { data } = await API.patch("/auth/me/password", {
        currentPassword: passwordData.currentPassword,
        newPassword: passwordData.newPassword,
      });

      setPasswordSuccess(
        data.message ||
          tr(
            "Password-ka waa la beddelay. Fadlan dib u soo gal.",
            "Password changed successfully. Please log in again.",
          ),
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
          message: tr(
            "Password-ka waa la beddelay. Fadlan ku soo gal password-ka cusub.",
            "Your password has been changed. Please log in with your new password.",
          ),
        },
      });
    } catch (error) {
      setPasswordError(
        error.response?.data?.message ||
          tr(
            "Password-ka lama beddeli karin.",
            "Unable to change your password.",
          ),
      );
    } finally {
      setPasswordSaving(false);
    }
  };

  const roleLabels = {
    user: tr("Macmiil", "Customer"),
    agent: tr("Dilaal / Iibiye", "Agent / Seller"),
    admin: tr("Maamule", "Administrator"),
  };

  if (profileLoading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <div className="flex items-center gap-3 text-emerald-700">
          <Loader2 className="w-6 h-6 animate-spin" />
          <span className="font-medium">
            {tr(
              "Profile-ka waa la soo akhrinayaa...",
              "Loading your profile...",
            )}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 py-10">
      <div className="mb-8">
        <p className="text-sm font-semibold text-emerald-700 mb-2">
          {tr("DEJINTA AKOONKA", "ACCOUNT SETTINGS")}
        </p>

        <h1 className="text-3xl font-extrabold text-slate-900">
          {tr("Profile-kayga", "My Profile")}
        </h1>

        <p className="text-slate-500 mt-2">
          {tr(
            "Maamul xogtaada gaarka ah iyo amniga akoonkaaga.",
            "Manage your personal information and account security.",
          )}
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
            {tr(
              "Akoonkaaga iyo doorkaaga waxaa maamula Hantiraad.",
              "Your account and role are managed by Hantiraad.",
            )}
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
                  {tr("Xogta Profile-ka", "Profile Information")}
                </h2>

                <p className="text-sm text-slate-500">
                  {tr(
                    "Cusboonaysii magacaaga iyo telefoonkaaga.",
                    "Update your name and phone number.",
                  )}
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
                  {tr("Magaca oo buuxa", "Full Name")}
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
                    // required
                    className="w-full rounded-xl border border-slate-300 pl-10 pr-4 py-3 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-2">
                  {tr("Email-ka", "Email Address")}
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
                  {tr(
                    "Email-ka lagama beddeli karo qaybtaan.",
                    "Your email address cannot be changed here.",
                  )}
                </p>
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-2">
                  {tr("Lambarka telefoonka", "Phone Number")}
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
                    // required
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

                {profileSaving
                  ? tr("Waa la kaydinayaa...", "Saving...")
                  : tr("Kaydi isbeddellada", "Save Changes")}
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
                  {tr("Amniga Password-ka", "Password Security")}
                </h2>

                <p className="text-sm text-slate-500">
                  {tr(
                    "Beddel password-ka si aad u ilaaliso akoonkaaga.",
                    "Change your password to keep your account secure.",
                  )}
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
                  {tr("Password-ka hadda", "Current Password")}
                </label>

                <div className="relative">
                  <Lock className="absolute left-3 top-3.5 w-4 h-4 text-slate-400" />

                  <input
                    type="password"
                    name="currentPassword"
                    value={passwordData.currentPassword}
                    onChange={handlePasswordChange}
                    autoComplete="current-password"
                    // required
                    className="w-full rounded-xl border border-slate-300 pl-10 pr-4 py-3 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-2">
                  {tr("Password-ka cusub", "New Password")}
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
                    // required
                    className="w-full rounded-xl border border-slate-300 pl-10 pr-4 py-3 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
                  />
                </div>

                <p className="text-xs text-slate-400 mt-2">
                  {tr(
                    "Waa inuu ka koobnaadaa 8 ilaa 128 xaraf.",
                    "Must contain between 8 and 128 characters.",
                  )}
                </p>
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-2">
                  {tr("Xaqiiji password-ka cusub", "Confirm New Password")}
                </label>

                <div className="relative">
                  <Lock className="absolute left-3 top-3.5 w-4 h-4 text-slate-400" />

                  <input
                    type="password"
                    name="confirmPassword"
                    value={passwordData.confirmPassword}
                    onChange={handlePasswordChange}
                    autoComplete="new-password"
                    // required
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

                {passwordSaving
                  ? tr("Waa la beddelayaa...", "Changing...")
                  : tr("Beddel password-ka", "Change Password")}
              </button>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}
