import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Home,
  LogOut,
  Menu,
  X,
  ShieldCheck,
  Building2,
  UserCheck,
  UserCircle,
} from "lucide-react";

import { useAuth } from "../context/useAuth";
import API from "../api/axios";

export default function DashboardLayout({
  title,
  menuItems,
  activeTab,
  setActiveTab,
  children,
}) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);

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

  const roleBadge = {
    admin: {
      label: "Maamule Guud (Admin)",
      color: "bg-amber-500/20 text-amber-300 border-amber-500/30",
      icon: ShieldCheck,
    },
    agent: {
      label: "Dilaal / Iibiye",
      color: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
      icon: Building2,
    },
    user: {
      label: "Macmiil (User)",
      color: "bg-sky-500/20 text-sky-300 border-sky-500/30",
      icon: UserCheck,
    },
  }[user?.role || "user"];

  const RoleIcon = roleBadge.icon;

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 bg-slate-900/60 z-40 lg:hidden"
        />
      )}

      <aside
        className={`fixed lg:static inset-y-0 left-0 z-50 w-72 bg-slate-900 text-white flex flex-col transition-transform duration-300 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        }`}
      >
        <div className="h-16 px-6 flex items-center justify-between border-b border-slate-800">
          <Link
            to="/"
            className="flex items-center gap-2.5 text-xl font-extrabold tracking-tight text-white"
          >
            <div className="bg-emerald-600 p-1.5 rounded-lg">
              <Home className="w-5 h-5 text-white" />
            </div>
            <span>
              Hanti<span className="text-emerald-400">raad</span>
            </span>
          </Link>

          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden text-slate-400 hover:text-white"
            aria-label="Close sidebar"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        <div className="p-5 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-full bg-emerald-700 flex items-center justify-center font-bold text-lg text-white">
              {user?.name?.charAt(0).toUpperCase()}
            </div>

            <div className="overflow-hidden">
              <p className="font-semibold text-sm text-white truncate">
                {user?.name}
              </p>
              <p className="text-xs text-slate-400 truncate">{user?.email}</p>
            </div>
          </div>

          <div
            className={`mt-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border ${roleBadge.color}`}
          >
            <RoleIcon className="w-3.5 h-3.5" />
            <span>{roleBadge.label}</span>
          </div>
        </div>

        <nav className="flex-1 px-4 py-6 space-y-1.5 overflow-y-auto">
          {menuItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;

            return (
              <button
                type="button"
                key={item.id}
                onClick={() => {
                  setActiveTab(item.id);
                  setSidebarOpen(false);
                }}
                className={`w-full flex items-center justify-between px-4 py-3 rounded-xl text-sm font-medium transition ${
                  isActive
                    ? "bg-emerald-600 text-white shadow-lg shadow-emerald-900/50"
                    : "text-slate-300 hover:bg-slate-800 hover:text-white"
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="w-5 h-5" />
                  {item.label}
                </span>

                {item.badge > 0 && (
                  <span
                    className={`px-2 py-0.5 text-xs rounded-full font-bold ${
                      isActive
                        ? "bg-white text-emerald-700"
                        : "bg-amber-500 text-slate-900"
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-2">
          <Link
            to="/profile"
            onClick={() => setSidebarOpen(false)}
            className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm text-slate-300 hover:bg-slate-800 hover:text-white transition"
          >
            <UserCircle className="w-4 h-4" />
            Profile-kayga
          </Link>

          <Link
            to="/"
            className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm text-slate-300 hover:bg-slate-800 hover:text-white transition"
          >
            <Home className="w-4 h-4" />
            Bogga Hore (Public)
          </Link>

          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm text-red-400 hover:bg-red-500/10 transition"
          >
            <LogOut className="w-4 h-4" />
            Ka Bax System-ka
          </button>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between sticky top-0 z-30">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100"
              aria-label="Open sidebar"
            >
              <Menu className="w-6 h-6" />
            </button>

            <h1 className="text-xl font-bold text-slate-800">{title}</h1>
          </div>

          <div className="text-xs sm:text-sm text-slate-500 font-medium">
            Hantiraad Real Estate System
          </div>
        </header>

        <main className="flex-1 p-6 max-w-7xl w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
