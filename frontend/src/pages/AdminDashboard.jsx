import { useState, useEffect, useMemo, useCallback } from "react";
import API from "../api/axios";
import DashboardLayout from "../components/DashboardLayout";
import { useAuth } from "../context/useAuth";
import { useLanguage } from "../context/useLanguage";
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
  UserCheck,
  UserX,
  RefreshCw,
  AlertCircle,
  CheckCircle,
  MessageSquare,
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
  const { user: currentUser } = useAuth();
  const { language } = useLanguage();

  const isEnglish = language === "en";

  const tr = (somali, english) => (isEnglish ? english : somali);

  const [activeTab, setActiveTab] = useState("overview");
  const [properties, setProperties] = useState([]);
  const [users, setUsers] = useState([]);
  const [inquiries, setInquiries] = useState([]);
  const [processingInquiryId, setProcessingInquiryId] = useState(null);
  const [inquiryError, setInquiryError] = useState("");
  const [inquirySuccess, setInquirySuccess] = useState("");
  const [inquiryFilter, setInquiryFilter] = useState("all");

  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [userSearch, setUserSearch] = useState("");
  const [userRoleFilter, setUserRoleFilter] = useState("all");
  const [userStatusFilter, setUserStatusFilter] = useState("all");

  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");
  const [actionMessage, setActionMessage] = useState(null);
  const [processingUserId, setProcessingUserId] = useState(null);
  const [processingPropertyId, setProcessingPropertyId] = useState(null);
  const [rejectionModal, setRejectionModal] = useState(null);
  const [rejectionReason, setRejectionReason] = useState("");
  const [rejectionError, setRejectionError] = useState("");

  const loadAdminData = useCallback(async () => {
    const [propRes, userRes, inquiryRes] = await Promise.all([
      API.get("/properties/admin/all"),
      API.get("/auth/users"),
      API.get("/inquiries/agent"),
    ]);

    setProperties(Array.isArray(propRes.data) ? propRes.data : []);
    setUsers(Array.isArray(userRes.data) ? userRes.data : []);
    setInquiries(Array.isArray(inquiryRes.data) ? inquiryRes.data : []);
  }, []);

  useEffect(() => {
    let isActive = true;

    const fetchInitialData = async () => {
      setLoading(true);
      setPageError("");

      try {
        const [propRes, userRes, inquiryRes] = await Promise.all([
          API.get("/properties/admin/all"),
          API.get("/auth/users"),
          API.get("/inquiries/agent"),
        ]);

        if (!isActive) return;

        setProperties(Array.isArray(propRes.data) ? propRes.data : []);
        setUsers(Array.isArray(userRes.data) ? userRes.data : []);
        setInquiries(Array.isArray(inquiryRes.data) ? inquiryRes.data : []);
      } catch (error) {
        if (!isActive) return;

        setPageError(
          error.response?.data?.message ||
            "Dashboard-ka lama soo gelin karin. Fadlan isku day mar kale.",
        );
      } finally {
        if (isActive) {
          setLoading(false);
        }
      }
    };

    fetchInitialData();

    return () => {
      isActive = false;
    };
  }, []);

  const showMessage = (type, message) => {
    setActionMessage({ type, message });
  };

  const refreshAdminData = async () => {
    try {
      await loadAdminData();
      return true;
    } catch (error) {
      showMessage(
        "error",
        error.response?.data?.message || "Xogta lama cusboonaysiin karin.",
      );
      return false;
    }
  };

  // Property moderation
  const updateStatus = async (id, status) => {
    if (status === "rejected") {
      setRejectionModal({ propertyId: id });
      setRejectionReason("");
      setRejectionError("");
      return;
    }

    setProcessingPropertyId(id);
    setActionMessage(null);

    try {
      await API.patch(`/properties/${id}/status`, {
        status,
      });

      showMessage("success", "Hantida si guul leh ayaa loo ansixiyay.");

      await refreshAdminData();
    } catch (error) {
      showMessage(
        "error",
        error.response?.data?.message || "Xaaladda hantida lama beddeli karin.",
      );
    } finally {
      setProcessingPropertyId(null);
    }
  };

  const submitRejection = async (event) => {
    event.preventDefault();

    const trimmedReason = rejectionReason.trim();

    if (trimmedReason.length < 5 || trimmedReason.length > 1000) {
      setRejectionError(
        "Sababta diidmada waa inay u dhexeysaa 5 ilaa 1000 xaraf.",
      );
      return;
    }

    if (!rejectionModal) return;

    setProcessingPropertyId(rejectionModal.propertyId);
    setActionMessage(null);
    setRejectionError("");

    try {
      await API.patch(`/properties/${rejectionModal.propertyId}/status`, {
        status: "rejected",
        rejectionReason: trimmedReason,
      });

      setRejectionModal(null);
      setRejectionReason("");

      showMessage(
        "success",
        "Hantida waa la diiday, sababtana waa la kaydiyay.",
      );

      await refreshAdminData();
    } catch (error) {
      setRejectionError(
        error.response?.data?.message ||
          "Hantida lama diidi karin. Fadlan mar kale isku day.",
      );
    } finally {
      setProcessingPropertyId(null);
    }
  };

  const deleteProperty = async (id) => {
    const confirmed = window.confirm(
      "Ma hubtaa inaad si joogto ah u tirtirto hantidan?",
    );

    if (!confirmed) return;

    setProcessingPropertyId(id);
    setActionMessage(null);

    try {
      await API.delete(`/properties/${id}`);

      showMessage("success", "Hantida si guul leh ayaa loo tirtiray.");
      await refreshAdminData();
    } catch (error) {
      showMessage(
        "error",
        error.response?.data?.message || "Hantida lama tirtiri karin.",
      );
    } finally {
      setProcessingPropertyId(null);
    }
  };

  // User account management
  const toggleUserStatus = async (targetUser) => {
    const nextStatus = !targetUser.isActive;

    if (!nextStatus && targetUser._id === currentUser?._id) {
      showMessage(
        "error",
        "Ma deactivate-gareyn kartid account-ka aad hadda isticmaalayso.",
      );
      return;
    }

    const confirmed = window.confirm(
      nextStatus
        ? `Ma hubtaa inaad activate-gareyso account-ka ${targetUser.name}?`
        : `Ma hubtaa inaad deactivate-gareyso account-ka ${targetUser.name}?`,
    );

    if (!confirmed) return;

    setProcessingUserId(targetUser._id);
    setActionMessage(null);

    try {
      const response = await API.patch(`/auth/users/${targetUser._id}/status`, {
        isActive: nextStatus,
      });

      setUsers((previousUsers) =>
        previousUsers.map((item) =>
          item._id === targetUser._id
            ? { ...item, isActive: response.data.user.isActive }
            : item,
        ),
      );

      showMessage(
        "success",
        response.data.message ||
          "Account status-ka si guul leh ayaa loo beddelay.",
      );
    } catch (error) {
      showMessage(
        "error",
        error.response?.data?.message ||
          "Account status-ka lama beddeli karin.",
      );
    } finally {
      setProcessingUserId(null);
    }
  };

  const updateInquiryStatus = async (id, status) => {
    setProcessingInquiryId(id);
    setInquiryError("");
    setInquirySuccess("");

    try {
      const { data } = await API.patch(`/inquiries/${id}/status`, {
        status,
      });

      setInquiries((previousInquiries) =>
        previousInquiries.map((inquiry) =>
          inquiry._id === id
            ? { ...inquiry, status: data.inquiry?.status || status }
            : inquiry,
        ),
      );

      setInquirySuccess(
        data.message || "Xaaladda codsiga si guul leh ayaa loo beddelay.",
      );
    } catch (error) {
      setInquiryError(
        error.response?.data?.message || "Xaaladda codsiga lama beddeli karin.",
      );
    } finally {
      setProcessingInquiryId(null);
    }
  };

  // Dashboard statistics
  const stats = useMemo(() => {
    const pendingCount = properties.filter(
      (property) => property.status === "pending",
    ).length;

    const approvedCount = properties.filter(
      (property) => property.status === "approved",
    ).length;

    const totalValue = properties.reduce(
      (total, property) => total + (Number(property.price) || 0),
      0,
    );

    const activeUsers = users.filter((item) => item.isActive !== false).length;

    const inactiveUsers = users.length - activeUsers;

    const categoryData = [
      {
        name: "Guryo (House)",
        count: properties.filter(
          (property) => property.propertyCategory === "house",
        ).length,
      },
      {
        name: "Dhulal (Land)",
        count: properties.filter(
          (property) => property.propertyCategory === "land",
        ).length,
      },
      {
        name: "Apartments",
        count: properties.filter(
          (property) => property.propertyCategory === "apartment",
        ).length,
      },
    ];

    const typeData = [
      {
        name: "Kiro (Rent)",
        value: properties.filter((property) => property.listingType === "rent")
          .length,
      },
      {
        name: "Iib (Sale)",
        value: properties.filter((property) => property.listingType === "sale")
          .length,
      },
    ];

    const pendingInquiries = inquiries.filter(
      (inquiry) => inquiry.status === "pending",
    ).length;

    const contactedInquiries = inquiries.filter(
      (inquiry) => inquiry.status === "contacted",
    ).length;

    const closedInquiries = inquiries.filter(
      (inquiry) => inquiry.status === "closed",
    ).length;

    return {
      pendingCount,
      approvedCount,
      totalValue,
      activeUsers,
      inactiveUsers,
      categoryData,
      typeData,
      pendingInquiries,
      contactedInquiries,
      closedInquiries,
    };
  }, [properties, users, inquiries]);

  const COLORS = ["#047857", "#D97706"];

  const menuItems = [
    {
      id: "overview",
      label: tr("Guudmar & Jaantusyo", "Overview & Charts"),
      icon: LayoutDashboard,
    },
    {
      id: "properties",
      label: tr("Maamulka Hantida", "Property Management"),
      icon: Building2,
      badge: stats.pendingCount,
    },
    {
      id: "users",
      label: tr("Isticmaalayaasha", "Users"),
      icon: Users,
      badge: stats.inactiveUsers,
    },
    {
      id: "inquiries",
      label: tr("Maamulka Weydiimaha", "Inquiry Management"),
      icon: MessageSquare,
      badge: stats.pendingInquiries,
    },
  ];

  // Property filtering
  const filteredProperties = properties.filter((property) => {
    const title = String(property.title || "").toLowerCase();
    const district = String(property.location?.district || "").toLowerCase();
    const agentName = String(property.agent?.name || "").toLowerCase();

    const query = searchTerm.toLowerCase();

    const matchesSearch =
      title.includes(query) ||
      district.includes(query) ||
      agentName.includes(query);

    const matchesStatus =
      statusFilter === "all" || property.status === statusFilter;

    return matchesSearch && matchesStatus;
  });

  // User filtering
  const filteredUsers = users.filter((item) => {
    const query = userSearch.toLowerCase();

    const matchesSearch =
      String(item.name || "")
        .toLowerCase()
        .includes(query) ||
      String(item.email || "")
        .toLowerCase()
        .includes(query) ||
      String(item.phone || "")
        .toLowerCase()
        .includes(query);

    const matchesRole =
      userRoleFilter === "all" || item.role === userRoleFilter;

    const matchesStatus =
      userStatusFilter === "all" ||
      (userStatusFilter === "active" && item.isActive !== false) ||
      (userStatusFilter === "inactive" && item.isActive === false);

    return matchesSearch && matchesRole && matchesStatus;
  });

  const formatDate = (date) => {
    if (!date) return "—";

    const parsedDate = new Date(date);

    return Number.isNaN(parsedDate.getTime())
      ? "—"
      : parsedDate.toLocaleDateString();
  };

  return (
    <DashboardLayout
      title="Qaybta Maamulka Guud (Admin)"
      menuItems={menuItems}
      activeTab={activeTab}
      setActiveTab={setActiveTab}
    >
      <div className="space-y-5">
        {actionMessage && (
          <div
            role="alert"
            className={`flex items-start gap-3 rounded-xl border p-4 ${
              actionMessage.type === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-red-200 bg-red-50 text-red-800"
            }`}
          >
            {actionMessage.type === "success" ? (
              <CheckCircle className="w-5 h-5 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            )}

            <p className="text-sm font-medium">{actionMessage.message}</p>

            <button
              type="button"
              onClick={() => setActionMessage(null)}
              className="ml-auto text-sm font-bold"
              aria-label="Close message"
            >
              ×
            </button>
          </div>
        )}

        {pageError && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
          >
            <p className="font-semibold">{pageError}</p>

            <button
              type="button"
              onClick={() => {
                setPageError("");
                setLoading(true);

                refreshAdminData().finally(() => {
                  setLoading(false);
                });
              }}
              className="mt-3 inline-flex items-center gap-2 font-bold underline"
            >
              <RefreshCw className="w-4 h-4" />
              Mar kale isku day
            </button>
          </div>
        )}

        {loading ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-12 flex flex-col items-center justify-center">
            <RefreshCw className="w-8 h-8 animate-spin text-emerald-600" />
            <p className="mt-4 text-sm text-slate-500">
              Dashboard-ka waa la soo gelinayaa...
            </p>
          </div>
        ) : (
          <>
            {/* TAB 1: OVERVIEW & CHARTS */}
            {activeTab === "overview" && (
              <div className="space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                  {/* Total Properties */}
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center justify-between">
                    <div>
                      <p className="text-xs font-semibold text-slate-500 uppercase">
                        {tr("Wadarta Hantida", "Total Properties")}
                      </p>

                      <p className="text-3xl font-extrabold text-slate-900 mt-1">
                        {properties.length}
                      </p>
                    </div>

                    <div className="bg-emerald-50 p-3.5 rounded-xl text-emerald-700">
                      <Building2 className="w-6 h-6" />
                    </div>
                  </div>

                  {/* Awaiting Approval */}
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center justify-between">
                    <div>
                      <p className="text-xs font-semibold text-slate-500 uppercase">
                        {tr("Sugaya Ansixin", "Awaiting Approval")}
                      </p>

                      <p className="text-3xl font-extrabold text-amber-600 mt-1">
                        {stats.pendingCount}
                      </p>
                    </div>

                    <div className="bg-amber-50 p-3.5 rounded-xl text-amber-600">
                      <Clock className="w-6 h-6" />
                    </div>
                  </div>

                  {/* Total Users */}
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center justify-between">
                    <div>
                      <p className="text-xs font-semibold text-slate-500 uppercase">
                        {tr("Isticmaalayaasha", "Total Users")}
                      </p>

                      <p className="text-3xl font-extrabold text-slate-900 mt-1">
                        {users.length}
                      </p>

                      <p className="text-xs text-emerald-700 mt-1">
                        {stats.activeUsers} {tr("firfircoon", "active")}
                      </p>
                    </div>

                    <div className="bg-sky-50 p-3.5 rounded-xl text-sky-600">
                      <Users className="w-6 h-6" />
                    </div>
                  </div>

                  {/* Total Property Value */}
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center justify-between">
                    <div>
                      <p className="text-xs font-semibold text-slate-500 uppercase">
                        {tr("Wadarta Qiimaha Hantida", "Total Property Value")}
                      </p>

                      <p className="text-2xl font-extrabold text-emerald-700 mt-1">
                        ${stats.totalValue.toLocaleString()}
                      </p>

                      <p className="text-xs text-slate-400 mt-1">
                        {tr(
                          "Isku darka qiimaha kirada iyo iibka",
                          "Combined value of rental and sale listings",
                        )}
                      </p>
                    </div>

                    <div className="bg-emerald-50 p-3.5 rounded-xl text-emerald-700">
                      <DollarSign className="w-6 h-6" />
                    </div>
                  </div>
                </div>

                {/* Charts */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {/* Properties by Category */}
                  <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
                    <h3 className="font-bold text-slate-800 mb-4">
                      {tr(
                        "Tirada Hantida Nooc Kasta",
                        "Properties by Category",
                      )}
                    </h3>

                    <div className="h-72">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={stats.categoryData}>
                          <XAxis
                            dataKey="name"
                            stroke="#64748b"
                            fontSize={12}
                          />

                          <YAxis
                            allowDecimals={false}
                            stroke="#64748b"
                            fontSize={12}
                          />

                          <Tooltip />

                          <Bar
                            dataKey="count"
                            fill="#047857"
                            radius={[8, 8, 0, 0]}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  {/* Rent vs Sale Distribution */}
                  <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
                    <h3 className="font-bold text-slate-800 mb-4">
                      {tr("Saamiga Kiro vs. Iib", "Rent vs. Sale Distribution")}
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
                            {stats.typeData.map((item, index) => (
                              <Cell
                                key={item.name}
                                fill={COLORS[index % COLORS.length]}
                              />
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
                      placeholder={tr(
                        "Raadi hanti, xaafad, ama magaca dilaalka...",
                        "Search property, district, or agent name...",
                      )}
                      className="w-full pl-10 pr-4 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-600"
                      value={searchTerm}
                      onChange={(event) => setSearchTerm(event.target.value)}
                    />

                    <select
                      className="border border-slate-300 rounded-xl px-3 py-2 text-sm outline-none"
                      value={statusFilter}
                      onChange={(event) => setStatusFilter(event.target.value)}
                    >
                      <option value="all">
                        {tr("Dhammaan Xaaladaha", "All Statuses")}
                      </option>
                      <option value="pending">
                        {tr("Sugaya Ansixin", "Pending")}
                      </option>
                      <option value="approved">
                        {tr("La Ansixiyay", "Approved")}
                      </option>
                      <option value="rejected">
                        {tr("La Diiday", "Rejected")}
                      </option>
                    </select>
                  </div>

                  <select
                    className="border border-slate-300 rounded-xl px-3 py-2 text-sm outline-none"
                    value={statusFilter}
                    onChange={(event) => setStatusFilter(event.target.value)}
                  >
                    <option value="all">
                      {tr("Dhammaan Xaaladaha", "All Statuses")}
                    </option>
                    <option value="pending">
                      {tr("Sugaya Ansixin", "Pending Approval")}
                    </option>
                    <option value="approved">
                      {tr("La Ansixiyay", "Approved")}
                    </option>
                    <option value="rejected">
                      {tr("La Diiday", "Rejected")}
                    </option>
                  </select>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-50 text-slate-600 text-xs uppercase border-b">
                      <tr>
                        <th className="p-4">{tr("Hantida", "Property")}</th>
                        <th className="p-4">{tr("Dilaalka", "Agent")}</th>
                        <th className="p-4">{tr("Qiimaha", "Price")}</th>
                        <th className="p-4">{tr("Xaaladda", "Status")}</th>
                        <th className="p-4 text-right">
                          {tr("Go'aannada", "Actions")}
                        </th>
                      </tr>
                    </thead>

                    <tbody className="divide-y divide-slate-100 text-sm">
                      {filteredProperties.map((property) => {
                        const isProcessing =
                          processingPropertyId === property._id;

                        return (
                          <tr
                            key={property._id}
                            className="hover:bg-slate-50/80"
                          >
                            <td className="p-4">
                              <div className="flex items-center gap-3 min-w-56">
                                <img
                                  src={
                                    property.images?.[0] ||
                                    "https://placehold.co/60x60?text=No+Image"
                                  }
                                  alt={property.title || "Property"}
                                  className="w-12 h-12 rounded-lg object-cover"
                                />

                                <div>
                                  <p className="font-bold text-slate-900">
                                    {property.title || "Untitled property"}
                                  </p>
                                  <p className="text-xs text-slate-500">
                                    {property.location?.district || "—"} •{" "}
                                    {property.propertyCategory || "—"}
                                  </p>
                                </div>
                              </div>
                            </td>

                            <td className="p-4">
                              <p className="font-medium text-slate-800">
                                {property.agent?.name || "Unknown agent"}
                              </p>
                              <p className="text-xs text-slate-500">
                                {property.agent?.phone || "—"}
                              </p>
                            </td>

                            <td className="p-4 font-bold text-emerald-700 whitespace-nowrap">
                              ${(Number(property.price) || 0).toLocaleString()}
                            </td>

                            <td className="p-4">
                              <span
                                className={`px-2.5 py-1 rounded-full text-xs font-bold uppercase ${
                                  property.status === "approved"
                                    ? "bg-emerald-100 text-emerald-700"
                                    : property.status === "rejected"
                                      ? "bg-red-100 text-red-700"
                                      : "bg-amber-100 text-amber-700"
                                }`}
                              >
                                {property.status === "approved"
                                  ? tr("La Ansixiyay", "Approved")
                                  : property.status === "rejected"
                                    ? tr("La Diiday", "Rejected")
                                    : property.status === "pending"
                                      ? tr("Sugaya Ansixin", "Pending")
                                      : tr("Lama yaqaan", "Unknown")}
                              </span>

                              {property.status === "rejected" &&
                                property.rejectionReason && (
                                  <p className="mt-2 text-xs text-red-600 max-w-48">
                                    {property.rejectionReason}
                                  </p>
                                )}
                            </td>

                            <td className="p-4 text-right whitespace-nowrap">
                              <div className="flex justify-end gap-1.5">
                                <button
                                  type="button"
                                  disabled={
                                    isProcessing ||
                                    property.status === "approved"
                                  }
                                  onClick={() =>
                                    updateStatus(property._id, "approved")
                                  }
                                  title={tr("Ansixi", "Approve")}
                                  className="p-2 bg-emerald-50 text-emerald-700 hover:bg-emerald-600 hover:text-white rounded-lg transition disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  {isProcessing ? (
                                    <RefreshCw className="w-4 h-4 animate-spin" />
                                  ) : (
                                    <CheckCircle2 className="w-4 h-4" />
                                  )}
                                </button>

                                <button
                                  type="button"
                                  disabled={
                                    isProcessing ||
                                    property.status === "rejected"
                                  }
                                  onClick={() =>
                                    updateStatus(property._id, "rejected")
                                  }
                                  title={tr("Diid", "Reject")}
                                  className="p-2 bg-amber-50 text-amber-700 hover:bg-amber-600 hover:text-white rounded-lg transition disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  <XCircle className="w-4 h-4" />
                                </button>

                                <button
                                  type="button"
                                  disabled={isProcessing}
                                  onClick={() => deleteProperty(property._id)}
                                  title={tr("Tirtir", "Delete")}
                                  className="p-2 bg-red-50 text-red-700 hover:bg-red-600 hover:text-white rounded-lg transition disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}

                      {filteredProperties.length === 0 && (
                        <tr>
                          <td
                            colSpan={5}
                            className="p-10 text-center text-slate-500"
                          >
                            {tr(
                              "Wax hanti ah lagama helin raadintaada.",
                              "No properties found matching your search.",
                            )}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* TAB: INQUIRY MANAGEMENT */}
            {activeTab === "inquiries" && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div className="rounded-xl border border-amber-200 bg-white p-4">
                    <p className="text-sm text-amber-700">
                      {tr("Codsiyada Sugaya", "Pending Inquiries")}
                    </p>
                    <p className="mt-1 text-2xl font-bold text-amber-700">
                      {stats.pendingInquiries}
                    </p>
                  </div>

                  <div className="rounded-xl border border-sky-200 bg-white p-4">
                    <p className="text-sm text-sky-700">
                      {tr("Codsiyada lala Xiriiray", "Contacted Inquiries")}
                    </p>
                    <p className="mt-1 text-2xl font-bold text-sky-700">
                      {stats.contactedInquiries}
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <p className="text-sm text-slate-600">
                      {tr("Codsiyada Xiran", "Closed Inquiries")}
                    </p>
                    <p className="mt-1 text-2xl font-bold text-slate-700">
                      {stats.closedInquiries}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5">
                  <div>
                    <h2 className="font-bold text-slate-900">
                      {tr("Dhammaan Codsiyada", "All Inquiries")} (
                      {inquiries.length})
                    </h2>

                    <p className="mt-1 text-sm text-slate-500">
                      {tr(
                        "Maamul codsiyada ay macaamiishu u direen dilaallada.",
                        "Manage inquiries submitted by customers to agents.",
                      )}
                    </p>
                  </div>

                  <select
                    value={inquiryFilter}
                    onChange={(event) => setInquiryFilter(event.target.value)}
                    className="rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-600"
                  >
                    <option value="all">
                      {tr("Dhammaan xaaladaha", "All Statuses")}
                    </option>
                    <option value="pending">{tr("Sugaya", "Pending")}</option>
                    <option value="contacted">
                      {tr("Lala Xiriiray", "Contacted")}
                    </option>
                    <option value="closed">{tr("La Xiray", "Closed")}</option>
                  </select>
                </div>

                {inquiryError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700"
                  >
                    {inquiryError}
                  </div>
                )}

                {inquirySuccess && (
                  <div
                    role="status"
                    className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700"
                  >
                    {inquirySuccess}
                  </div>
                )}

                {inquiries.filter(
                  (inquiry) =>
                    inquiryFilter === "all" || inquiry.status === inquiryFilter,
                ).length === 0 ? (
                  <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-slate-500">
                    {tr(
                      "Wax codsi ah lagama helin xaaladdan.",
                      "No inquiries found for this status.",
                    )}
                  </div>
                ) : (
                  inquiries
                    .filter(
                      (inquiry) =>
                        inquiryFilter === "all" ||
                        inquiry.status === inquiryFilter,
                    )
                    .map((inquiry) => {
                      const isProcessing = processingInquiryId === inquiry._id;

                      return (
                        <article
                          key={inquiry._id}
                          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
                        >
                          <div className="flex flex-col justify-between gap-4 lg:flex-row">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="font-bold text-slate-900">
                                  {inquiry.user?.name ||
                                    tr("Macmiil", "Customer")}
                                </h3>

                                <span className="text-sm text-slate-500">
                                  {inquiry.user?.email || ""}
                                </span>

                                <span
                                  className={`rounded-full px-2.5 py-1 text-xs font-bold uppercase ${
                                    inquiry.status === "pending"
                                      ? "bg-amber-100 text-amber-700"
                                      : inquiry.status === "contacted"
                                        ? "bg-sky-100 text-sky-700"
                                        : "bg-slate-100 text-slate-700"
                                  }`}
                                >
                                  {inquiry.status === "pending"
                                    ? tr("Sugaya", "Pending")
                                    : inquiry.status === "contacted"
                                      ? tr("Lala Xiriiray", "Contacted")
                                      : inquiry.status === "closed"
                                        ? tr("La Xiray", "Closed")
                                        : tr("Lama yaqaan", "Unknown")}
                                </span>
                              </div>

                              <div className="mt-2 grid grid-cols-1 gap-1 text-sm text-slate-600 sm:grid-cols-2">
                                <p>
                                  {tr(
                                    "Telefoonka Macmiilka:",
                                    "Customer Phone:",
                                  )}{" "}
                                  <strong className="text-slate-900">
                                    {inquiry.phone ||
                                      inquiry.user?.phone ||
                                      "—"}
                                  </strong>
                                </p>
                                <p>
                                  {tr("Dilaal:", "Agent:")}{" "}
                                  <strong className="text-slate-900">
                                    {inquiry.agent?.name || "—"}
                                  </strong>
                                </p>
                                <p className="sm:col-span-2">
                                  {tr("Hanti:", "Property:")}{" "}
                                  <strong className="text-slate-900">
                                    {inquiry.property?.title ||
                                      tr(
                                        "Hantida lama heli karo",
                                        "Property unavailable",
                                      )}
                                  </strong>
                                </p>
                              </div>

                              <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
                                {inquiry.message}
                              </div>

                              <p className="mt-2 text-xs text-slate-400">
                                {formatDate(inquiry.createdAt)}
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 lg:flex-col lg:items-end">
                              {inquiry.status === "pending" && (
                                <button
                                  type="button"
                                  disabled={isProcessing}
                                  onClick={() =>
                                    updateInquiryStatus(
                                      inquiry._id,
                                      "contacted",
                                    )
                                  }
                                  className="rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                                >
                                  {isProcessing
                                    ? tr("Waa la fulinayaa...", "Processing...")
                                    : tr(
                                        "Calaamadee in lala xiriiray",
                                        "Mark Contacted",
                                      )}
                                </button>
                              )}

                              {inquiry.status === "contacted" && (
                                <button
                                  type="button"
                                  disabled={isProcessing}
                                  onClick={() =>
                                    updateInquiryStatus(inquiry._id, "closed")
                                  }
                                  className="rounded-xl bg-slate-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
                                >
                                  {isProcessing
                                    ? tr("Waa la fulinayaa...", "Processing...")
                                    : tr("Xir Codsiga", "Close Inquiry")}
                                </button>
                              )}

                              {inquiry.status === "closed" && (
                                <span className="text-xs font-semibold text-slate-500">
                                  {tr("Codsiga waa la xiray", "Inquiry closed")}
                                </span>
                              )}
                            </div>
                          </div>
                        </article>
                      );
                    })
                )}
              </div>
            )}

            {/* TAB 3: USERS MANAGEMENT */}
            {activeTab === "users" && (
              <div className="space-y-5">
                {/* User statistics */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="bg-white rounded-xl border border-slate-200 p-4">
                    <p className="text-sm text-slate-500">
                      {tr("Dhammaan Isticmaalayaasha", "Total Users")}
                    </p>
                    <p className="text-2xl font-bold text-slate-900 mt-1">
                      {users.length}
                    </p>
                  </div>

                  <div className="bg-white rounded-xl border border-emerald-200 p-4">
                    <p className="text-sm text-emerald-700">
                      {tr("Akoonnada Firfircoon", "Active Accounts")}
                    </p>
                    <p className="text-2xl font-bold text-emerald-700 mt-1">
                      {stats.activeUsers}
                    </p>
                  </div>

                  <div className="bg-white rounded-xl border border-red-200 p-4">
                    <p className="text-sm text-red-700">
                      {tr("Akoonnada Aan Firfircoonayn", "Inactive Accounts")}
                    </p>
                    <p className="text-2xl font-bold text-red-700 mt-1">
                      {stats.inactiveUsers}
                    </p>
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                  <div className="p-5 border-b border-slate-200 space-y-4">
                    <div>
                      <h3 className="font-bold text-slate-800">
                        {tr("Maamulka Isticmaalayaasha", "User Management")}
                      </h3>

                      <p className="text-sm text-slate-500 mt-1">
                        {tr(
                          "Maamul akoonnada iyo xaaladda isticmaalayaasha.",
                          "Manage user accounts and their status.",
                        )}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div className="relative">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />

                        <input
                          type="text"
                          placeholder={tr(
                            "Raadi magac, email ama telefoon...",
                            "Search name, email, or phone...",
                          )}
                          value={userSearch}
                          onChange={(event) =>
                            setUserSearch(event.target.value)
                          }
                          className="w-full pl-10 pr-4 py-2.5 border border-slate-300 rounded-xl text-sm outline-none focus:border-emerald-600"
                        />
                      </div>

                      <select
                        value={userRoleFilter}
                        onChange={(event) =>
                          setUserRoleFilter(event.target.value)
                        }
                        className="border border-slate-300 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-emerald-600"
                      >
                        <option value="all">
                          {tr("Dhammaan Doorarka", "All Roles")}
                        </option>
                        <option value="admin">{tr("Maamule", "Admin")}</option>
                        <option value="agent">{tr("Dilaal", "Agent")}</option>
                        <option value="user">{tr("Isticmaale", "User")}</option>
                      </select>

                      <select
                        value={userStatusFilter}
                        onChange={(event) =>
                          setUserStatusFilter(event.target.value)
                        }
                        className="border border-slate-300 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-emerald-600"
                      >
                        <option value="all">
                          {tr("Dhammaan Akoonnada", "All Accounts")}
                        </option>
                        <option value="active">
                          {tr("Firfircoon", "Active")}
                        </option>
                        <option value="inactive">
                          {tr("Aan Firfircoonayn", "Inactive")}
                        </option>
                      </select>
                    </div>
                  </div>

                  <div className="px-5 py-3 bg-slate-50 border-b border-slate-200">
                    <p className="text-xs font-medium text-slate-500">
                      {tr("Waxaa la helay", "Found")} {filteredUsers.length}{" "}
                      {tr("isticmaale.", "users.")}
                    </p>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead className="bg-slate-50 text-slate-600 text-xs uppercase border-b">
                        <tr>
                          <th className="p-4">{tr("Magaca", "Name")}</th>
                          <th className="p-4">{tr("Iimayl", "Email")}</th>
                          <th className="p-4">{tr("Telefoonka", "Phone")}</th>
                          <th className="p-4">{tr("Doorka", "Role")}</th>
                          <th className="p-4">
                            {tr("Xaaladda Akoonka", "Account Status")}
                          </th>
                          <th className="p-4">{tr("Taariikhda", "Date")}</th>
                          <th className="p-4 text-right">
                            {tr("Ficillada", "Actions")}
                          </th>
                        </tr>
                      </thead>

                      <tbody className="divide-y divide-slate-100">
                        {filteredUsers.map((item) => {
                          const isCurrentUser = item._id === currentUser?._id;

                          const isActive = item.isActive !== false;
                          const isProcessing = processingUserId === item._id;

                          return (
                            <tr key={item._id} className="hover:bg-slate-50">
                              <td className="p-4">
                                <p className="font-bold text-slate-900">
                                  {item.name || tr("Lama yaqaan", "Unknown")}
                                </p>

                                {isCurrentUser && (
                                  <span className="text-xs text-emerald-700 font-medium">
                                    {tr("Akoonkaaga", "Your account")}
                                  </span>
                                )}
                              </td>

                              <td className="p-4 text-slate-600">
                                {item.email || "—"}
                              </td>

                              <td className="p-4 text-slate-600 whitespace-nowrap">
                                {item.phone || "—"}
                              </td>

                              <td className="p-4">
                                <span
                                  className={`px-2.5 py-1 rounded-full text-xs font-bold uppercase ${
                                    item.role === "admin"
                                      ? "bg-amber-100 text-amber-800"
                                      : item.role === "agent"
                                        ? "bg-emerald-100 text-emerald-800"
                                        : "bg-slate-100 text-slate-700"
                                  }`}
                                >
                                  {item.role === "admin"
                                    ? "Admin"
                                    : item.role === "agent"
                                      ? tr("Dilaal", "Agent")
                                      : item.role === "user"
                                        ? tr("Isticmaale", "User")
                                        : tr("Lama yaqaan", "Unknown")}
                                </span>
                              </td>

                              <td className="p-4">
                                <span
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold ${
                                    isActive
                                      ? "bg-emerald-100 text-emerald-700"
                                      : "bg-red-100 text-red-700"
                                  }`}
                                >
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full ${
                                      isActive ? "bg-emerald-600" : "bg-red-600"
                                    }`}
                                  />
                                  {isActive
                                    ? tr("Firfircoon", "Active")
                                    : tr("Aan Firfircoonayn", "Inactive")}
                                </span>
                              </td>

                              <td className="p-4 text-slate-500 whitespace-nowrap">
                                {formatDate(item.createdAt)}
                              </td>

                              <td className="p-4 text-right">
                                <button
                                  type="button"
                                  disabled={isProcessing || isCurrentUser}
                                  onClick={() => toggleUserStatus(item)}
                                  title={
                                    isCurrentUser
                                      ? tr(
                                          "Ma beddeli kartid xaaladda akoonkaaga",
                                          "You cannot change your own account status",
                                        )
                                      : isActive
                                        ? tr(
                                            "Demi Akoonka",
                                            "Deactivate account",
                                          )
                                        : tr(
                                            "Dhaqaaji Akoonka",
                                            "Activate account",
                                          )
                                  }
                                  className={`inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-bold transition disabled:opacity-40 disabled:cursor-not-allowed ${
                                    isActive
                                      ? "bg-red-50 text-red-700 hover:bg-red-600 hover:text-white"
                                      : "bg-emerald-50 text-emerald-700 hover:bg-emerald-600 hover:text-white"
                                  }`}
                                >
                                  {isProcessing ? (
                                    <RefreshCw className="w-4 h-4 animate-spin" />
                                  ) : isActive ? (
                                    <UserX className="w-4 h-4" />
                                  ) : (
                                    <UserCheck className="w-4 h-4" />
                                  )}

                                  {isProcessing
                                    ? tr("Waa la fulinayaa...", "Processing...")
                                    : isActive
                                      ? tr("Demi Akoonka", "Deactivate")
                                      : tr("Dhaqaaji Akoonka", "Activate")}
                                </button>
                              </td>
                            </tr>
                          );
                        })}

                        {filteredUsers.length === 0 && (
                          <tr>
                            <td
                              colSpan={7}
                              className="p-10 text-center text-slate-500"
                            >
                              {tr(
                                "Wax isticmaale ah lagama helin raadintaada.",
                                "No users found matching your search.",
                              )}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
      {rejectionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl">
            <div className="mb-5 flex items-start justify-between">
              <div>
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-red-100 text-red-600">
                  <AlertCircle className="h-6 w-6" />
                </div>

                <h2 className="text-xl font-bold text-slate-900">
                  {tr("Diidmada Hantida", "Reject Property")}
                </h2>

                <p className="mt-1 text-sm text-slate-500">
                  {tr(
                    "Sharax sababta hantidan aan loo ansixin karin.",
                    "Explain why this property cannot be approved.",
                  )}
                </p>
              </div>

              <button
                type="button"
                disabled={processingPropertyId !== null}
                onClick={() => {
                  setRejectionModal(null);
                  setRejectionReason("");
                  setRejectionError("");
                }}
                className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
                aria-label={tr("Xir daaqadda", "Close modal")}
              >
                <XCircle className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={submitRejection}>
              <label
                htmlFor="rejection-reason"
                className="mb-2 block text-sm font-semibold text-slate-700"
              >
                {tr("Sababta diidmada", "Rejection reason")}
              </label>

              <textarea
                id="rejection-reason"
                value={rejectionReason}
                onChange={(event) => {
                  setRejectionReason(event.target.value);
                  setRejectionError("");
                }}
                rows={5}
                maxLength={1000}
                placeholder={tr(
                  "Tusaale: Sawirrada hantidu ma cadda, fadlan soo geli sawirro tayo leh...",
                  "Example: The property images are unclear. Please upload high-quality images...",
                )}
                disabled={processingPropertyId !== null}
                className="w-full resize-none rounded-xl border border-slate-300 p-4 text-sm outline-none transition placeholder:text-slate-400 focus:border-red-500 focus:ring-2 focus:ring-red-100 disabled:bg-slate-50"
              />

              <div className="mt-2 flex items-center justify-between">
                <span
                  className={`text-xs ${
                    rejectionReason.trim().length < 5
                      ? "text-red-500"
                      : "text-emerald-600"
                  }`}
                >
                  {rejectionReason.trim().length < 5
                    ? tr(
                        "Ugu yaraan 5 xaraf ayaa loo baahan yahay.",
                        "At least 5 characters are required.",
                      )
                    : tr("Sababtu waa diyaar.", "Reason is ready.")}
                </span>

                <span className="text-xs text-slate-500">
                  {rejectionReason.length}/1000
                </span>
              </div>

              {rejectionError && (
                <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">
                  {rejectionError}
                </p>
              )}

              <div className="mt-6 flex justify-end gap-3">
                <button
                  type="button"
                  disabled={processingPropertyId !== null}
                  onClick={() => {
                    setRejectionModal(null);
                    setRejectionReason("");
                    setRejectionError("");
                  }}
                  className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  {tr("Ka noqo", "Cancel")}
                </button>

                <button
                  type="submit"
                  disabled={
                    processingPropertyId !== null ||
                    rejectionReason.trim().length < 5 ||
                    rejectionReason.trim().length > 1000
                  }
                  className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {processingPropertyId !== null && (
                    <RefreshCw className="h-4 w-4 animate-spin" />
                  )}

                  {processingPropertyId !== null
                    ? tr("Waa la dirayaa...", "Submitting...")
                    : tr("Xaqiiji Diidmada", "Confirm Rejection")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
