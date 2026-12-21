import { useState, useEffect, useMemo } from "react";
import API from "../api/axios";
import DashboardLayout from "../components/DashboardLayout";
import {
  LayoutDashboard,
  Building2,
  Users,
  CheckCircle2,
  XCircle,
  Trash2,
  Clock,
  DollarSign,
  Search,
} from "lucide-react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend,
} from "recharts";

export default function AdminDashboard() {
  const [activeTab, setActiveTab] = useState("overview");
  const [properties, setProperties] = useState([]);
  const [users, setUsers] = useState([]);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  const loadAdminData = async () => {
    const [propRes, userRes] = await Promise.all([
      API.get("/properties/admin/all"),
      API.get("/auth/users"),
    ]);
    setProperties(propRes.data);
    setUsers(userRes.data);
  };

  useEffect(() => {
    let isActive = true;

    const fetchInitialData = async () => {
      try {
        const [propRes, userRes] = await Promise.all([
          API.get("/properties/admin/all"),
          API.get("/auth/users"),
        ]);

        if (!isActive) return;

        setProperties(propRes.data);
        setUsers(userRes.data);
      } catch (error) {
        console.error("Failed to load admin dashboard:", error);
      }
    };

    fetchInitialData();

    return () => {
      isActive = false;
    };
  }, []);

  const updateStatus = async (id, status) => {
    await API.patch(`/properties/${id}/status`, { status });
    loadAdminData();
  };

  const deleteProperty = async (id) => {
    if (confirm("Ma hubtaa inaad si joogto ah u tirtirto hantidan?")) {
      await API.delete(`/properties/${id}`);
      loadAdminData();
    }
  };

  // Xisaabinta Tirakoobka (KPIs & Charts Data)
  const stats = useMemo(() => {
    const pendingCount = properties.filter(
      (p) => p.status === "pending",
    ).length;
    const approvedCount = properties.filter(
      (p) => p.status === "approved",
    ).length;
    const totalValue = properties.reduce((acc, p) => acc + (p.price || 0), 0);

    // Garaafka Noocyada Hantida (Guri, Dhul, Apartment)
    const categoryData = [
      {
        name: "Guryo (House)",
        count: properties.filter((p) => p.propertyCategory === "house").length,
      },
      {
        name: "Dhulal (Land)",
        count: properties.filter((p) => p.propertyCategory === "land").length,
      },
      {
        name: "Apartments",
        count: properties.filter((p) => p.propertyCategory === "apartment")
          .length,
      },
    ];

    // Garaafka Kiro vs Iib
    const typeData = [
      {
        name: "Kiro (Rent)",
        value: properties.filter((p) => p.listingType === "rent").length,
      },
      {
        name: "Iib (Sale)",
        value: properties.filter((p) => p.listingType === "sale").length,
      },
    ];

    return { pendingCount, approvedCount, totalValue, categoryData, typeData };
  }, [properties]);

  const COLORS = ["#047857", "#D97706"];

  const menuItems = [
    { id: "overview", label: "Guudmar & Charts", icon: LayoutDashboard },
    {
      id: "properties",
      label: "Maamulka Hantida",
      icon: Building2,
      badge: stats.pendingCount,
    },
    { id: "users", label: "Isticmaalayaasha", icon: Users },
  ];

  // Shaandhaynta Guryaha
  const filteredProperties = properties.filter((p) => {
    const matchesSearch =
      p.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
      p.location?.district?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      p.agent?.name?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus = statusFilter === "all" || p.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  return (
    <DashboardLayout
      title="Qaybta Maamulka Guud (Admin)"
      menuItems={menuItems}
      activeTab={activeTab}
      setActiveTab={setActiveTab}
    >
      {/* TAB 1: OVERVIEW & CHARTS */}
      {activeTab === "overview" && (
        <div className="space-y-6">
          {/* KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-slate-500 uppercase">
                  Wadarta Hantida
                </p>
                <p className="text-3xl font-extrabold text-slate-900 mt-1">
                  {properties.length}
                </p>
              </div>
              <div className="bg-emerald-50 p-3.5 rounded-xl text-emerald-700">
                <Building2 className="w-6 h-6" />
              </div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-slate-500 uppercase">
                  Sugaya Ansixin
                </p>
                <p className="text-3xl font-extrabold text-amber-600 mt-1">
                  {stats.pendingCount}
                </p>
              </div>
              <div className="bg-amber-50 p-3.5 rounded-xl text-amber-600">
                <Clock className="w-6 h-6" />
              </div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-slate-500 uppercase">
                  Isticmaalayaasha
                </p>
                <p className="text-3xl font-extrabold text-slate-900 mt-1">
                  {users.length}
                </p>
              </div>
              <div className="bg-sky-50 p-3.5 rounded-xl text-sky-600">
                <Users className="w-6 h-6" />
              </div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-slate-500 uppercase">
                  Qiimaha Guud
                </p>
                <p className="text-2xl font-extrabold text-emerald-700 mt-1">
                  ${stats.totalValue.toLocaleString()}
                </p>
              </div>
              <div className="bg-emerald-50 p-3.5 rounded-xl text-emerald-700">
                <DollarSign className="w-6 h-6" />
              </div>
            </div>
          </div>

          {/* Charts Section */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
              <h3 className="font-bold text-slate-800 mb-4">
                Tirada Hantida Nooc Kasta
              </h3>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={stats.categoryData}>
                    <XAxis dataKey="name" stroke="#64748b" fontSize={12} />
                    <YAxis
                      allowDecimals={false}
                      stroke="#64748b"
                      fontSize={12}
                    />
                    <Tooltip />
                    <Bar dataKey="count" fill="#047857" radius={[8, 8, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
              <h3 className="font-bold text-slate-800 mb-4">
                Saamiga Kiro vs. Iib
              </h3>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={stats.typeData}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      outerRadius={90}
                      label
                    >
                      {stats.typeData.map((_, idx) => (
                        <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PROPERTIES MANAGEMENT */}
      {activeTab === "properties" && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row gap-3 justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
              <input
                type="text"
                placeholder="Raadi hanti, xaafad, ama magaca dilaalka..."
                className="w-full pl-10 pr-4 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-600"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
            <select
              className="border border-slate-300 rounded-xl px-3 py-2 text-sm outline-none"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="all">Dhammaan Xaaladaha</option>
              <option value="pending">Sugaya Ansixin (Pending)</option>
              <option value="approved">La Ansixiyay (Approved)</option>
              <option value="rejected">La Diiday (Rejected)</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 text-slate-600 text-xs uppercase border-b">
                <tr>
                  <th className="p-4">Hantida</th>
                  <th className="p-4">Dilaalka</th>
                  <th className="p-4">Qiimaha</th>
                  <th className="p-4">Xaaladda</th>
                  <th className="p-4 text-right">Go'aan (Actions)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredProperties.map((p) => (
                  <tr key={p._id} className="hover:bg-slate-50/80">
                    <td className="p-4 flex items-center gap-3">
                      <img
                        src={p.images?.[0] || "https://via.placeholder.com/60"}
                        alt=""
                        className="w-12 h-12 rounded-lg object-cover"
                      />
                      <div>
                        <p className="font-bold text-slate-900">{p.title}</p>
                        <p className="text-xs text-slate-500">
                          {p.location?.district} • {p.propertyCategory}
                        </p>
                      </div>
                    </td>
                    <td className="p-4">
                      <p className="font-medium text-slate-800">
                        {p.agent?.name}
                      </p>
                      <p className="text-xs text-slate-500">{p.agent?.phone}</p>
                    </td>
                    <td className="p-4 font-bold text-emerald-700">
                      ${p.price.toLocaleString()}
                    </td>
                    <td className="p-4">
                      <span
                        className={`px-2.5 py-1 rounded-full text-xs font-bold uppercase ${
                          p.status === "approved"
                            ? "bg-emerald-100 text-emerald-700"
                            : p.status === "rejected"
                              ? "bg-red-100 text-red-700"
                              : "bg-amber-100 text-amber-700"
                        }`}
                      >
                        {p.status}
                      </span>
                    </td>
                    <td className="p-4 text-right space-x-1.5">
                      <button
                        onClick={() => updateStatus(p._id, "approved")}
                        title="Ansixi"
                        className="p-2 bg-emerald-50 text-emerald-700 hover:bg-emerald-600 hover:text-white rounded-lg transition"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => updateStatus(p._id, "rejected")}
                        title="Diid"
                        className="p-2 bg-amber-50 text-amber-700 hover:bg-amber-600 hover:text-white rounded-lg transition"
                      >
                        <XCircle className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => deleteProperty(p._id)}
                        title="Tirtir"
                        className="p-2 bg-red-50 text-red-700 hover:bg-red-600 hover:text-white rounded-lg transition"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: USERS MANAGEMENT */}
      {activeTab === "users" && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-5 border-b border-slate-200">
            <h3 className="font-bold text-slate-800">
              Dhammaan Isticmaalayaasha Diiwaangashan ({users.length})
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead className="bg-slate-50 text-slate-600 text-xs uppercase border-b">
                <tr>
                  <th className="p-4">Magaca</th>
                  <th className="p-4">Email</th>
                  <th className="p-4">Telefoonka</th>
                  <th className="p-4">Doorka (Role)</th>
                  <th className="p-4">Taariikhda</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u._id} className="hover:bg-slate-50">
                    <td className="p-4 font-bold text-slate-900">{u.name}</td>
                    <td className="p-4 text-slate-600">{u.email}</td>
                    <td className="p-4 text-slate-600">{u.phone}</td>
                    <td className="p-4">
                      <span
                        className={`px-2.5 py-1 rounded-full text-xs font-bold uppercase ${
                          u.role === "admin"
                            ? "bg-amber-100 text-amber-800"
                            : u.role === "agent"
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {u.role}
                      </span>
                    </td>
                    <td className="p-4 text-slate-500">
                      {new Date(u.createdAt).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
