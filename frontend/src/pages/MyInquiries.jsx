import { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import API from "../api/axios";
import DashboardLayout from "../components/DashboardLayout";
import {
  MapPin,
  Clock,
  CheckCircle,
  ExternalLink,
  MessageSquare,
  AlertCircle,
  RefreshCw,
} from "lucide-react";

const DEFAULT_IMAGE =
  "https://images.unsplash.com/photo-1564013799919-ab600027ffc6?auto=format&fit=crop&w=400&q=80";

const STATUS_DETAILS = {
  pending: {
    label: "Sugaya Jawaab",
    icon: Clock,
    className: "bg-amber-100 text-amber-700",
  },
  contacted: {
    label: "Dilaalku wuu kula soo xiriiray",
    icon: CheckCircle,
    className: "bg-sky-100 text-sky-700",
  },
  closed: {
    label: "Codsiga waa la xiray",
    icon: CheckCircle,
    className: "bg-slate-100 text-slate-700",
  },
};

export default function MyInquiries() {
  const [inquiries, setInquiries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeTab, setActiveTab] = useState("inquiries");

  const loadInquiries = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const { data } = await API.get("/inquiries/my-inquiries");

      if (!Array.isArray(data)) {
        throw new Error("Xogta codsiyada ma laha qaab sax ah.");
      }

      setInquiries(data);
    } catch (requestError) {
      setError(
        requestError.response?.data?.message ||
          requestError.message ||
          "Codsiyadaada lama soo heli karin. Fadlan mar kale isku day.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  // Initial fetch: no synchronous state update is triggered by calling
  // loadInquiries directly from the effect.
  useEffect(() => {
    let isActive = true;

    const fetchInquiries = async () => {
      try {
        const { data } = await API.get("/inquiries/my-inquiries");

        if (!Array.isArray(data)) {
          throw new Error("Xogta codsiyada ma laha qaab sax ah.");
        }

        if (isActive) {
          setInquiries(data);
          setError("");
        }
      } catch (requestError) {
        if (isActive) {
          setError(
            requestError.response?.data?.message ||
              requestError.message ||
              "Codsiyadaada lama soo heli karin. Fadlan mar kale isku day.",
          );
        }
      } finally {
        if (isActive) {
          setLoading(false);
        }
      }
    };

    fetchInquiries();

    return () => {
      isActive = false;
    };
  }, []);

  const menuItems = [
    {
      id: "inquiries",
      label: "Codsiyadayda",
      icon: MessageSquare,
      badge: inquiries.length,
    },
  ];

  const formatDate = (date) => {
    if (!date) return "—";

    const parsedDate = new Date(date);

    if (Number.isNaN(parsedDate.getTime())) return "—";

    return parsedDate.toLocaleDateString();
  };

  return (
    <DashboardLayout
      title="Xarunta Macmiilka (My Inquiries)"
      menuItems={menuItems}
      activeTab={activeTab}
      setActiveTab={setActiveTab}
    >
      {loading ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white p-10 text-center">
          <RefreshCw className="h-8 w-8 animate-spin text-emerald-600" />
          <p className="mt-4 text-sm text-slate-500">
            Waa la soo raraya codsiyadaada...
          </p>
        </div>
      ) : error ? (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-white p-8 text-center shadow-sm"
        >
          <AlertCircle className="mx-auto h-9 w-9 text-red-500" />
          <h2 className="mt-3 font-bold text-slate-900">
            Xogta codsiyada lama soo heli karin
          </h2>
          <p className="mt-2 text-sm text-red-600">{error}</p>

          <button
            type="button"
            onClick={loadInquiries}
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-5 py-2.5 font-semibold text-white transition hover:bg-emerald-800"
          >
            <RefreshCw className="h-4 w-4" />
            Mar kale isku day
          </button>
        </div>
      ) : inquiries.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
          <MessageSquare className="mx-auto h-10 w-10 text-slate-300" />
          <h2 className="mt-3 font-bold text-slate-900">
            Weli wax codsi ah ma aadan dirin
          </h2>
          <p className="mb-4 mt-2 text-sm text-slate-500">
            Marka aad xiiseyso guri ama dhul, waxaad halkan ka arki doontaa
            codsiyada aad dirtay.
          </p>
          <Link
            to="/"
            className="inline-block rounded-xl bg-emerald-700 px-5 py-2.5 font-medium text-white transition hover:bg-emerald-800"
          >
            Baar Guryaha & Dhulalka
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-bold text-slate-900">
                Codsiyadaada ({inquiries.length})
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                La soco xaaladda fariimaha aad dirtay.
              </p>
            </div>

            <button
              type="button"
              onClick={loadInquiries}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className="h-4 w-4" />
              Cusboonaysii
            </button>
          </div>

          {inquiries.map((inquiry) => {
            const status =
              STATUS_DETAILS[inquiry.status] || STATUS_DETAILS.pending;
            const StatusIcon = status.icon;

            return (
              <article
                key={inquiry._id}
                className="flex flex-col items-start justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center"
              >
                <div className="flex min-w-0 items-start gap-4">
                  <img
                    src={inquiry.property?.images?.[0] || DEFAULT_IMAGE}
                    alt={inquiry.property?.title || "Property"}
                    className="h-20 w-24 flex-shrink-0 rounded-xl bg-slate-100 object-cover"
                  />

                  <div className="min-w-0">
                    {inquiry.property ? (
                      <>
                        <h3 className="text-lg font-bold text-slate-900">
                          {inquiry.property.title}
                        </h3>

                        <p className="text-sm font-bold text-emerald-700">
                          $
                          {(
                            Number(inquiry.property.price) || 0
                          ).toLocaleString()}
                        </p>

                        <p className="mt-1 flex items-center gap-1 text-xs text-slate-500">
                          <MapPin className="h-3.5 w-3.5 text-emerald-600" />
                          {inquiry.property.location?.district || "—"}
                        </p>
                      </>
                    ) : (
                      <p className="text-sm font-bold text-red-600">
                        Hantidan waa la tirtiray ama lama heli karo.
                      </p>
                    )}

                    <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
                      <span className="font-semibold text-slate-900">
                        Fariintaada:
                      </span>{" "}
                      {inquiry.message}
                    </div>

                    {inquiry.phone && (
                      <p className="mt-2 text-xs text-slate-500">
                        Telefoonka aad bixisay: {inquiry.phone}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex w-full flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 sm:w-auto sm:flex-col sm:items-end sm:border-t-0 sm:pt-0">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${status.className}`}
                  >
                    <StatusIcon className="h-3.5 w-3.5" />
                    {status.label}
                  </span>

                  <span className="text-xs text-slate-400">
                    {formatDate(inquiry.createdAt)}
                  </span>

                  {inquiry.property && (
                    <Link
                      to={`/property/${inquiry.property._id}`}
                      className="inline-flex items-center gap-1 text-sm font-semibold text-emerald-700 hover:underline"
                    >
                      Arag Hantida
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Link>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </DashboardLayout>
  );
}
