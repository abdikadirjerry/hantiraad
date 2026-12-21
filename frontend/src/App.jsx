import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";

import { AuthProvider } from "./context/AuthContext";
import { FavoritesProvider } from "./context/FavoritesContext";
import { LanguageProvider } from "./context/LanguageContext";
import { useAuth } from "./context/useAuth";

import Navbar from "./components/Navbar";
import Footer from "./components/Footer";

import Home from "./pages/Home";
import PropertyDetails from "./pages/PropertyDetails";
import Login from "./pages/Login";
import Register from "./pages/Register";
import Profile from "./pages/Profile";
import AgentDashboard from "./pages/AgentDashboard";
import AdminDashboard from "./pages/AdminDashboard";
import MyInquiries from "./pages/MyInquiries";
import Favorites from "./pages/Favorites";

const PublicLayout = ({ children }) => (
  <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
    <Navbar />
    <main className="flex-1">{children}</main>
    <Footer />
  </div>
);

const ProtectedRoute = ({ children, allowedRoles }) => {
  const { user } = useAuth();

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return <Navigate to="/" replace />;
  }

  return children;
};

export default function App() {
  return (
    <LanguageProvider>
      <AuthProvider>
        <BrowserRouter>
          <FavoritesProvider>
            <Routes>
              <Route
                path="/"
                element={
                  <PublicLayout>
                    <Home />
                  </PublicLayout>
                }
              />

              <Route
                path="/property/:id"
                element={
                  <PublicLayout>
                    <PropertyDetails />
                  </PublicLayout>
                }
              />

              <Route
                path="/login"
                element={
                  <PublicLayout>
                    <Login />
                  </PublicLayout>
                }
              />

              <Route
                path="/register"
                element={
                  <PublicLayout>
                    <Register />
                  </PublicLayout>
                }
              />

              <Route
                path="/profile"
                element={
                  <ProtectedRoute>
                    <PublicLayout>
                      <Profile />
                    </PublicLayout>
                  </ProtectedRoute>
                }
              />

              <Route
                path="/my-inquiries"
                element={
                  <ProtectedRoute allowedRoles={["user"]}>
                    <MyInquiries />
                  </ProtectedRoute>
                }
              />

              <Route
                path="/favorites"
                element={
                  <ProtectedRoute allowedRoles={["user"]}>
                    <PublicLayout>
                      <Favorites />
                    </PublicLayout>
                  </ProtectedRoute>
                }
              />

              <Route
                path="/agent"
                element={
                  <ProtectedRoute allowedRoles={["agent", "admin"]}>
                    <AgentDashboard />
                  </ProtectedRoute>
                }
              />

              <Route
                path="/admin"
                element={
                  <ProtectedRoute allowedRoles={["admin"]}>
                    <AdminDashboard />
                  </ProtectedRoute>
                }
              />

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </FavoritesProvider>
        </BrowserRouter>
      </AuthProvider>
    </LanguageProvider>
  );
}
