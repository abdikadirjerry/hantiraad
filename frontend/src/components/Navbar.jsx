import { Link, useNavigate } from "react-router-dom";
import {
  Home,
  LogOut,
  ShieldCheck,
  PlusCircle,
  Heart,
  UserCircle,
} from "lucide-react";

import { useAuth } from "../context/useAuth";
import { useFavorites } from "../context/useFavorites";
import { useLanguage } from "../context/useLanguage";

import LanguageSwitcher from "./LanguageSwitcher";
import API from "../api/axios";

export default function Navbar() {
  const { user, logout } = useAuth();
  const { favorites } = useFavorites();
  const { t } = useLanguage();

  const navigate = useNavigate();

  const handleLogout = async () => {
    try {
      await API.post("/auth/logout");
    } catch (error) {
      console.error("Server logout failed:", error);
    } finally {
      logout();
      navigate("/login", { replace: true });
    }
  };

  const navLinkClass =
    "text-sm sm:text-base font-medium text-slate-600 transition-colors duration-200 hover:text-brand-gold focus-visible:text-brand-navy";

  return (
    <nav className="sticky top-0 z-50 border-b border-slate-200/80 bg-white/95 shadow-sm backdrop-blur-md">
      <div className="mx-auto flex min-h-20 max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
        <Link
          to="/"
          aria-label="HantiRaad home"
          className="group flex items-center gap-2.5 rounded-lg"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-navy text-brand-gold shadow-sm transition-transform duration-200 group-hover:scale-105">
            <Home className="h-5 w-5" strokeWidth={2.3} />
          </span>

          <span className="text-2xl font-extrabold tracking-tight text-brand-navy">
            Hanti<span className="text-brand-gold">Raad</span>
          </span>
        </Link>

        <div className="flex flex-wrap items-center gap-3 sm:gap-4 lg:gap-5">
          <Link to="/" className={navLinkClass}>
            {t("navbar.properties")}
          </Link>

          {user ? (
            <>
              {user.role === "user" && (
                <>
                  <Link to="/my-inquiries" className={navLinkClass}>
                    {t("navbar.inquiries")}
                  </Link>

                  <Link
                    to="/favorites"
                    className="flex items-center gap-1.5 text-sm font-medium text-slate-600 transition-colors hover:text-rose-600"
                  >
                    <Heart className="h-4 w-4" />
                    <span>{t("navbar.favorites")}</span>

                    {favorites.length > 0 && (
                      <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-100 px-1 text-xs font-bold text-rose-700">
                        {favorites.length}
                      </span>
                    )}
                  </Link>
                </>
              )}

              {user.role === "agent" && (
                <Link
                  to="/agent"
                  className="flex items-center gap-1.5 rounded-lg border border-brand-gold/30 bg-brand-gold/10 px-3 py-2 text-sm font-semibold text-brand-navy transition-colors hover:bg-brand-gold/20"
                >
                  <PlusCircle className="h-4 w-4 text-brand-gold" />
                  {t("navbar.agentPanel")}
                </Link>
              )}

              {user.role === "admin" && (
                <Link
                  to="/admin"
                  className="flex items-center gap-1.5 rounded-lg bg-brand-navy px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800"
                >
                  <ShieldCheck className="h-4 w-4 text-brand-gold" />
                  {t("navbar.adminPanel")}
                </Link>
              )}

              <Link
                to="/profile"
                className="flex items-center gap-1.5 text-sm font-medium text-slate-600 transition-colors hover:text-brand-gold"
              >
                <UserCircle className="h-4 w-4" />
                <span>{t("navbar.profile")}</span>
              </Link>

              <span className="hidden max-w-36 truncate text-sm text-slate-500 sm:inline">
                {user.name}
              </span>

              <button
                type="button"
                onClick={handleLogout}
                className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-red-600 transition-colors hover:bg-red-50"
              >
                <LogOut className="h-4 w-4" />
                {t("navbar.logout")}
              </button>
            </>
          ) : (
            <div className="flex items-center gap-2">
              <Link
                to="/login"
                className="rounded-lg px-3 py-2 text-sm font-semibold text-brand-navy transition-colors hover:bg-brand-silver"
              >
                {t("navbar.login")}
              </Link>

              <Link
                to="/register"
                className="rounded-lg bg-brand-navy px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-all duration-200 hover:bg-slate-800 hover:shadow-md"
              >
                {t("navbar.register")}
              </Link>
            </div>
          )}

          <LanguageSwitcher />
        </div>
      </div>
    </nav>
  );
}
