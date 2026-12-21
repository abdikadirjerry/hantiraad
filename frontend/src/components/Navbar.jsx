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

  return (
    <nav className="bg-white shadow-sm border-b sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 min-h-16 flex flex-wrap justify-between items-center gap-3 py-3">
        <Link
          to="/"
          className="flex items-center gap-2 text-2xl font-bold text-emerald-700"
        >
          <Home className="w-7 h-7" />
          <span>Hantiraad</span>
        </Link>

        <div className="flex flex-wrap items-center gap-3 sm:gap-4">
          <Link
            to="/"
            className="text-gray-600 hover:text-emerald-700 font-medium text-sm sm:text-base"
          >
            {t("navbar.properties")}
          </Link>

          {user ? (
            <>
              {user.role === "user" && (
                <>
                  <Link
                    to="/my-inquiries"
                    className="text-gray-600 hover:text-emerald-700 font-medium text-sm sm:text-base"
                  >
                    {t("navbar.inquiries")}
                  </Link>

                  <Link
                    to="/favorites"
                    className="flex items-center gap-1.5 text-gray-600 hover:text-rose-600 font-medium text-sm sm:text-base"
                  >
                    <Heart className="w-4 h-4" />
                    <span>{t("navbar.favorites")}</span>

                    {favorites.length > 0 && (
                      <span className="min-w-5 h-5 px-1 rounded-full bg-rose-100 text-rose-700 text-xs flex items-center justify-center font-bold">
                        {favorites.length}
                      </span>
                    )}
                  </Link>
                </>
              )}

              {user.role === "agent" && (
                <Link
                  to="/agent"
                  className="flex items-center gap-1 bg-emerald-50 text-emerald-700 px-3 py-1.5 rounded-lg font-medium hover:bg-emerald-100 text-sm"
                >
                  <PlusCircle className="w-4 h-4" />
                  {t("navbar.agentPanel")}
                </Link>
              )}

              {user.role === "admin" && (
                <Link
                  to="/admin"
                  className="flex items-center gap-1 bg-amber-50 text-amber-700 px-3 py-1.5 rounded-lg font-medium hover:bg-amber-100 text-sm"
                >
                  <ShieldCheck className="w-4 h-4" />
                  {t("navbar.adminPanel")}
                </Link>
              )}

              <Link
                to="/profile"
                className="flex items-center gap-1.5 text-gray-600 hover:text-emerald-700 font-medium text-sm"
              >
                <UserCircle className="w-4 h-4" />
                <span>{t("navbar.profile")}</span>
              </Link>

              <span className="text-sm text-gray-500 hidden sm:inline">
                ({user.name})
              </span>

              <button
                type="button"
                onClick={handleLogout}
                className="flex items-center gap-1 text-red-600 hover:bg-red-50 px-3 py-1.5 rounded-lg text-sm font-medium"
              >
                <LogOut className="w-4 h-4" />
                {t("navbar.logout")}
              </button>
            </>
          ) : (
            <div className="flex items-center gap-2">
              <Link
                to="/login"
                className="text-gray-700 hover:text-emerald-700 px-3 py-2 font-medium"
              >
                {t("navbar.login")}
              </Link>

              <Link
                to="/register"
                className="bg-emerald-600 text-white px-4 py-2 rounded-lg font-medium hover:bg-emerald-700"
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
