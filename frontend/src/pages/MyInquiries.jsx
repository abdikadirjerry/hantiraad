import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import API from "../api/axios";
import DashboardLayout from "../components/DashboardLayout";
import {
  MapPin,
  Clock,
  CheckCircle,
  ExternalLink,
  MessageSquare,
} from "lucide-react";

export default function MyInquiries() {
  const [inquiries, setInquiries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("inquiries");

  const defaultImg =
    "https://images.unsplash.com/photo-1564013799919-ab600027ffc6?auto=format&fit=crop&w=400&q=80";

  useEffect(() => {
    API.get("/inquiries/my-inquiries")
      .then(({ data }) => setInquiries(data))
      .finally(() => setLoading(false));
  }, []);

  const menuItems = [
    {
      id: "inquiries",
      label: "Codsiyadayda",
      icon: MessageSquare,
      badge: inquiries.length,
    },
  ];

  return (
    <DashboardLayout
      title="Xarunta Macmiilka (My Inquiries)"
      menuItems={menuItems}
      activeTab={activeTab}
      setActiveTab={setActiveTab}
    >
      {loading ? (
        <div className="p-10 text-center text-slate-500">
          Waa la soo raraya codsiyadaada...
        </div>
      ) : inquiries.length === 0 ? (
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-10 text-center">
          <p className="text-slate-600 mb-4">
            Weli wax codsi ah ma aadan dirin.
          </p>
          <Link
            to="/"
            className="inline-block bg-emerald-700 text-white px-5 py-2.5 rounded-xl font-medium hover:bg-emerald-800 transition"
          >
            Baar Guryaha & Dhulalka
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {inquiries.map((inq) => (
            <div
              key={inq._id}
              className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 flex flex-col sm:flex-row gap-4 justify-between items-start sm:items-center"
            >
              <div className="flex items-start gap-4">
                <img
                  src={inq.property?.images?.[0] || defaultImg}
                  alt=""
                  className="w-24 h-20 object-cover rounded-xl flex-shrink-0 bg-slate-100"
                />
                <div>
                  {inq.property ? (
                    <>
                      <h3 className="font-bold text-lg text-slate-900">
                        {inq.property.title}
                      </h3>
                      <p className="text-emerald-700 font-bold text-sm">
                        ${inq.property.price?.toLocaleString()}
                      </p>
                      <p className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                        <MapPin className="w-3.5 h-3.5 text-emerald-600" />{" "}
                        {inq.property.location?.district}
                      </p>
                    </>
                  ) : (
                    <p className="font-bold text-red-600 text-sm">
                      Hantidan waa la tirtiray
                    </p>
                  )}
                  <div className="mt-2 bg-slate-50 p-2.5 rounded-xl text-sm text-slate-700 border border-slate-200">
                    <span className="font-semibold text-slate-900">
                      Fariintaada:
                    </span>{" "}
                    "{inq.message}"
                  </div>
                </div>
              </div>

              <div className="flex sm:flex-col items-center sm:items-end justify-between w-full sm:w-auto gap-3 border-t sm:border-t-0 pt-3 sm:pt-0">
                <span
                  className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold uppercase ${
                    inq.status === "contacted" || inq.status === "closed"
                      ? "bg-emerald-100 text-emerald-700"
                      : "bg-amber-100 text-amber-700"
                  }`}
                >
                  {inq.status === "pending" ? (
                    <>
                      <Clock className="w-3.5 h-3.5" /> Sugaya Jawaab
                    </>
                  ) : (
                    <>
                      <CheckCircle className="w-3.5 h-3.5" /> {inq.status}
                    </>
                  )}
                </span>
                <span className="text-xs text-slate-400">
                  {new Date(inq.createdAt).toLocaleDateString()}
                </span>
                {inq.property && (
                  <Link
                    to={`/property/${inq.property._id}`}
                    className="inline-flex items-center gap-1 text-sm text-emerald-700 hover:underline font-semibold"
                  >
                    Arag Guriga <ExternalLink className="w-3.5 h-3.5" />
                  </Link>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </DashboardLayout>
  );
}
