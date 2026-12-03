import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { Home, LogOut, User, ShieldCheck, PlusCircle } from "lucide-react";

export default function Navbar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    navigate("/login");
  };

  return (
    <nav className="bg-white shadow-sm border-b sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex justify-between items-center">
        <Link
          to="/"
          className="flex items-center gap-2 text-2xl font-bold text-emerald-700"
        >
          <Home className="w-7 h-7" />
          <span>Hantiraad</span>
        </Link>

        <div className="flex items-center gap-4">
          <Link
            to="/"
            className="text-gray-600 hover:text-emerald-700 font-medium"
          >
            Guryaha & Dhulka
          </Link>

          {user ? (
            <>
              <Link
                to="/my-inquiries"
                className="text-gray-600 hover:text-emerald-700 font-medium text-sm sm:text-base"
              >
                Codsiyadayda
              </Link>
              {user.role === "agent" && (
                <Link
                  to="/agent"
                  className="flex items-center gap-1 bg-emerald-50 text-emerald-700 px-3 py-1.5 rounded-lg font-medium hover:bg-emerald-100"
                >
                  <PlusCircle className="w-4 h-4" /> Agent Panel
                </Link>
              )}
              {user.role === "admin" && (
                <Link
                  to="/admin"
                  className="flex items-center gap-1 bg-amber-50 text-amber-700 px-3 py-1.5 rounded-lg font-medium hover:bg-amber-100"
                >
                  <ShieldCheck className="w-4 h-4" /> Admin Panel
                </Link>
              )}
              <span className="text-sm text-gray-500 hidden sm:inline">
                ({user.name})
              </span>
              <button
                onClick={handleLogout}
                className="flex items-center gap-1 text-red-600 hover:bg-red-50 px-3 py-1.5 rounded-lg text-sm font-medium"
              >
                <LogOut className="w-4 h-4" /> Ka Bax
              </button>
            </>
          ) : (
            <div className="flex items-center gap-2">
              <Link
                to="/login"
                className="text-gray-700 hover:text-emerald-700 px-3 py-2 font-medium"
              >
                Soo Gal
              </Link>
              <Link
                to="/register"
                className="bg-emerald-600 text-white px-4 py-2 rounded-lg font-medium hover:bg-emerald-700"
              >
                Is-diiwaangeli
              </Link>
            </div>
          )}
        </div>
      </div>
    </nav>
  );
}
