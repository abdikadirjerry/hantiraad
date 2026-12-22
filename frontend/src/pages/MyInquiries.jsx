import { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import API from "../api/axios";
import DashboardLayout from "../components/DashboardLayout";
import { useLanguage } from "../context/useLanguage";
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

const translate = (language, somali, english) =>
  language === "en" ? english : somali;

const getErrorMessage = (requestError, language) =>
  requestError.response?.data?.message ||
  requestError.message ||
  translate(
    language,
    "Codsiyadaada lama soo heli karin. Fadlan mar kale isku day.",
    "Your inquiries could not be loaded. Please try again.",
  );

export default function MyInquiries() {
  const { language } = useLanguage();

  const [inquiries, setInquiries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeTab, setActiveTab] = useState("inquiries");

  const STATUS_DETAILS = {
    pending: {
      label: translate(language, "Sugaya Jawaab", "Awaiting Response"),
      icon: Clock,
      className: "bg-amber-100 text-amber-700",
    },
    contacted: {
      label: translate(
        language,
        "Dilaalku wuu kula soo xiriiray",
        "Agent Has Contacted You",
      ),
      icon: CheckCircle,
      className: "bg-sky-100 text-sky-700",
    },
    closed: {
      label: translate(language, "Codsiga waa la xiray", "Inquiry Closed"),
      icon: CheckCircle,
      className: "bg-slate-100 text-slate-700",
    },
  };

  const loadInquiries = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const { data } = await API.get("/inquiries/my-inquiries");

      if (!Array.isArray(data)) {
        throw new Error(
          translate(
            language,
            "Xogta codsiyada ma laha qaab sax ah.",
            "The inquiry data has an invalid format.",
          ),
        );
      }

      setInquiries(data);
    } catch (requestError) {
      setError(getErrorMessage(requestError, language));
    } finally {
      setLoading(false);
    }
  }, [language]);

  useEffect(() => {
    let isActive = true;

    const fetchInquiries = async () => {
      try {
        const { data } = await API.get("/inquiries/my-inquiries");

        if (!Array.isArray(data)) {
          throw new Error(
            translate(
              language,
              "Xogta codsiyada ma laha qaab sax ah.",
              "The inquiry data has an invalid format.",
            ),
          );
        }

        if (isActive) {
          setInquiries(data);
          setError("");
        }
      } catch (requestError) {
        if (isActive) {
          setError(getErrorMessage(requestError, language));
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
  }, [language]);

  const menuItems = [
    {
      id: "inquiries",
      label: translate(language, "Codsiyadayda", "My Inquiries"),
      icon: MessageSquare,
      badge: inquiries.length,
    },
  ];

  const formatDate = (date) => {
    if (!date) return "—";

    const parsedDate = new Date(date);

    if (Number.isNaN(parsedDate.getTime())) return "—";

    return parsedDate.toLocaleDateString(language === "en" ? "en-US" : "so-SO");
  };

  return (
    <DashboardLayout
      title={translate(
        language,
        "Xarunta Macmiilka (My Inquiries)",
        "Customer Center (My Inquiries)",
      )}
      menuItems={menuItems}
      activeTab={activeTab}
      setActiveTab={setActiveTab}
    >
      {loading ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white p-10 text-center">
          <RefreshCw className="h-8 w-8 animate-spin text-emerald-600" />

          <p className="mt-4 text-sm text-slate-500">
            {translate(
              language,
              "Waa la soo raraya codsiyadaada...",
              "Loading your inquiries...",
            )}
          </p>
        </div>
      ) : error ? (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-white p-8 text-center shadow-sm"
        >
          <AlertCircle className="mx-auto h-9 w-9 text-red-500" />

          <h2 className="mt-3 font-bold text-slate-900">
            {translate(
              language,
              "Xogta codsiyada lama soo heli karin",
              "Unable to Load Inquiries",
            )}
          </h2>

          <p className="mt-2 text-sm text-red-600">{error}</p>

          <button
            type="button"
            onClick={loadInquiries}
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-5 py-2.5 font-semibold text-white transition hover:bg-emerald-800"
          >
            <RefreshCw className="h-4 w-4" />
            {translate(language, "Mar kale isku day", "Try Again")}
          </button>
        </div>
      ) : inquiries.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
          <MessageSquare className="mx-auto h-10 w-10 text-slate-300" />

          <h2 className="mt-3 font-bold text-slate-900">
            {translate(
              language,
              "Weli wax codsi ah ma aadan dirin",
              "You Haven't Sent Any Inquiries Yet",
            )}
          </h2>

          <p className="mb-4 mt-2 text-sm text-slate-500">
            {translate(
              language,
              "Marka aad xiiseyso guri ama dhul, waxaad halkan ka arki doontaa codsiyada aad dirtay.",
              "When you are interested in a house or land, you will see the inquiries you have sent here.",
            )}
          </p>

          <Link
            to="/"
            className="inline-block rounded-xl bg-emerald-700 px-5 py-2.5 font-medium text-white transition hover:bg-emerald-800"
          >
            {translate(
              language,
              "Baadh Guryaha & Dhulalka",
              "Browse Properties",
            )}
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-bold text-slate-900">
                {translate(language, "Codsiyadaada", "Your Inquiries")} (
                {inquiries.length})
              </h2>

              <p className="mt-1 text-sm text-slate-500">
                {translate(
                  language,
                  "La soco xaaladda fariimaha aad dirtay.",
                  "Track the status of the messages you have sent.",
                )}
              </p>
            </div>

            <button
              type="button"
              onClick={loadInquiries}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className="h-4 w-4" />
              {translate(language, "Cusboonaysii", "Refresh")}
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
                    alt={
                      inquiry.property?.title ||
                      translate(language, "Hanti", "Property")
                    }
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
                        {translate(
                          language,
                          "Hantidan waa la tirtiray ama lama heli karo.",
                          "This property has been deleted or is no longer available.",
                        )}
                      </p>
                    )}

                    <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
                      <span className="font-semibold text-slate-900">
                        {translate(language, "Fariintaada:", "Your Message:")}
                      </span>{" "}
                      {inquiry.message}
                    </div>

                    {inquiry.phone && (
                      <p className="mt-2 text-xs text-slate-500">
                        {translate(
                          language,
                          "Telefoonka aad bixisay:",
                          "Phone Number Provided:",
                        )}{" "}
                        {inquiry.phone}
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
                      {translate(language, "Arag Hantida", "View Property")}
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
