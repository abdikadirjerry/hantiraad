import { useState, useEffect } from "react";
import API from "../api/axios";
import DashboardLayout from "../components/DashboardLayout";
import {
  PlusCircle,
  Building2,
  MessageSquare,
  Trash2,
  Upload,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";

export default function AgentDashboard() {
  const [activeTab, setActiveTab] = useState("add");
  const [myProperties, setMyProperties] = useState([]);
  const [inquiries, setInquiries] = useState([]);
  const [images, setImages] = useState([]);
  const [previews, setPreviews] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [errors, setErrors] = useState({});

  const [form, setForm] = useState({
    title: "",
    description: "",
    price: "",
    listingType: "rent",
    propertyCategory: "house",
    district: "",
    landmark: "",
    bedrooms: "",
    bathrooms: "",
    areaSize: "",
  });

  const loadData = async () => {
    const [propRes, inqRes] = await Promise.all([
      API.get("/properties/agent/my-properties"),
      API.get("/inquiries/agent"),
    ]);
    setMyProperties(propRes.data);
    setInquiries(inqRes.data);
  };

  useEffect(() => {
    let isActive = true;

    const fetchInitialData = async () => {
      try {
        const [propRes, inqRes] = await Promise.all([
          API.get("/properties/agent/my-properties"),
          API.get("/inquiries/agent"),
        ]);

        if (!isActive) return;

        setMyProperties(propRes.data);
        setInquiries(inqRes.data);
      } catch (error) {
        console.error("Failed to load agent dashboard:", error);
      }
    };

    fetchInitialData();

    return () => {
      isActive = false;
    };
  }, []);

  // Form Validation Function
  const validateForm = () => {
    const newErrors = {};
    if (!form.title || form.title.trim().length < 5)
      newErrors.title = "Cinwaanku waa inuu ka koobnaadaa ugu yaraan 5 xaraf.";
    if (!form.price || Number(form.price) <= 0)
      newErrors.price = "Fadlan gali qiimo sax ah oo ka weyn $0.";
    if (!form.district || form.district.trim().length < 2)
      newErrors.district = "Fadlan qor magaca xaafadda.";
    if (form.propertyCategory === "land" && !form.areaSize.trim()) {
      newErrors.areaSize =
        "Dhulka waa inaad u qortaa cabbirkiisa (tusaale: 20m x 20m).";
    }
    if (!form.description || form.description.trim().length < 15) {
      newErrors.description =
        "Faahfaahintu waa inay ka badnaataa 15 xaraf si macmiilku u fahmo.";
    }
    if (images.length === 0)
      newErrors.images =
        "Fadlan soo dooro ugu yaraan 1 sawir oo muujinaya hantida.";

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleImageChange = (e) => {
    const files = Array.from(e.target.files).slice(0, 5);
    setImages(files);
    setPreviews(files.map((file) => URL.createObjectURL(file)));
    if (errors.images) setErrors({ ...errors, images: null });
  };

  const handleAddProperty = async (e) => {
    e.preventDefault();
    if (!validateForm()) return;

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("title", form.title);
      formData.append("description", form.description);
      formData.append("price", form.price);
      formData.append("listingType", form.listingType);
      formData.append("propertyCategory", form.propertyCategory);
      formData.append(
        "location",
        JSON.stringify({ district: form.district, landmark: form.landmark }),
      );
      formData.append(
        "specifications",
        JSON.stringify({
          bedrooms: Number(form.bedrooms) || 0,
          bathrooms: Number(form.bathrooms) || 0,
          areaSize: form.areaSize,
        }),
      );

      images.forEach((img) => formData.append("images", img));

      await API.post("/properties", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      alert(
        "Hantidaada si guul leh ayaa loo diray! Waxay sugaysaa ansixinta Admin-ka.",
      );
      setForm({
        title: "",
        description: "",
        price: "",
        listingType: "rent",
        propertyCategory: "house",
        district: "",
        landmark: "",
        bedrooms: "",
        bathrooms: "",
        areaSize: "",
      });
      setImages([]);
      setPreviews([]);
      loadData();
      setActiveTab("list");
    } catch (err) {
      alert(err.response?.data?.message || "Khalad ayaa dhacay");
    } finally {
      setUploading(false);
    }
  };

  const handleInquiryStatus = async (id, status) => {
    await API.patch(`/inquiries/${id}/status`, { status });
    loadData();
  };

  const handleDelete = async (id) => {
    if (confirm("Ma hubtaa inaad tirtirto hantidan?")) {
      await API.delete(`/properties/${id}`);
      loadData();
    }
  };

  const pendingInquiries = inquiries.filter(
    (i) => i.status === "pending",
  ).length;

  const menuItems = [
    { id: "add", label: "Soo Geli Hanti Cusub", icon: PlusCircle },
    { id: "list", label: "Hantidayda", icon: Building2 },
    {
      id: "inquiries",
      label: "Codsiyada Macaamiisha",
      icon: MessageSquare,
      badge: pendingInquiries,
    },
  ];

  return (
    <DashboardLayout
      title="Xarunta Dilaalka (Agent Panel)"
      menuItems={menuItems}
      activeTab={activeTab}
      setActiveTab={setActiveTab}
    >
      {/* TAB 1: ADD PROPERTY WITH VALIDATION */}
      {activeTab === "add" && (
        <div className="bg-white p-6 sm:p-8 rounded-2xl border border-slate-200 shadow-sm max-w-4xl">
          <h2 className="text-xl font-bold text-slate-900 mb-1">
            Diiwaangeli Guri ama Dhul Cusub
          </h2>
          <p className="text-sm text-slate-500 mb-6">
            Buuxi dhammaan xogta muhiimka ah si macmiilku u helo xog sax ah.
          </p>

          <form onSubmit={handleAddProperty} noValidate className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* Cinwaanka */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">
                  Cinwaanka Hantida *
                </label>
                <input
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="Tusaale: Guri Villa ah oo 4 qol leh"
                  className={`w-full border p-3 rounded-xl text-sm outline-none ${errors.title ? "border-red-500 bg-red-50/30" : "border-slate-300 focus:border-emerald-600"}`}
                />
                {errors.title && (
                  <p className="text-red-600 text-xs mt-1 flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5" /> {errors.title}
                  </p>
                )}
              </div>

              {/* Qiimaha */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">
                  Qiimaha ($) *
                </label>
                <input
                  type="number"
                  value={form.price}
                  onChange={(e) => setForm({ ...form, price: e.target.value })}
                  placeholder="Tusaale: 450"
                  className={`w-full border p-3 rounded-xl text-sm outline-none ${errors.price ? "border-red-500 bg-red-50/30" : "border-slate-300 focus:border-emerald-600"}`}
                />
                {errors.price && (
                  <p className="text-red-600 text-xs mt-1 flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5" /> {errors.price}
                  </p>
                )}
              </div>

              {/* Nooca Suuqa & Hantida */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">
                  Ujeedada (Kiro / Iib)
                </label>
                <select
                  value={form.listingType}
                  onChange={(e) =>
                    setForm({ ...form, listingType: e.target.value })
                  }
                  className="w-full border border-slate-300 p-3 rounded-xl text-sm outline-none"
                >
                  <option value="rent">Kiro (Rent)</option>
                  <option value="sale">Iib (Sale)</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">
                  Nooca Hantida
                </label>
                <select
                  value={form.propertyCategory}
                  onChange={(e) =>
                    setForm({ ...form, propertyCategory: e.target.value })
                  }
                  className="w-full border border-slate-300 p-3 rounded-xl text-sm outline-none"
                >
                  <option value="house">Guri (House)</option>
                  <option value="land">Dhul (Land)</option>
                  <option value="apartment">Apartment</option>
                </select>
              </div>

              {/* Xaafadda */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">
                  Xaafadda *
                </label>
                <input
                  value={form.district}
                  onChange={(e) =>
                    setForm({ ...form, district: e.target.value })
                  }
                  placeholder="Tusaale: Jigjiga Yar"
                  className={`w-full border p-3 rounded-xl text-sm outline-none ${errors.district ? "border-red-500 bg-red-50/30" : "border-slate-300 focus:border-emerald-600"}`}
                />
                {errors.district && (
                  <p className="text-red-600 text-xs mt-1 flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5" /> {errors.district}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">
                  Meel Caan ah oo u dhow (Landmark)
                </label>
                <input
                  value={form.landmark}
                  onChange={(e) =>
                    setForm({ ...form, landmark: e.target.value })
                  }
                  placeholder="Tusaale: Agagaarka Masjidka..."
                  className="w-full border border-slate-300 p-3 rounded-xl text-sm outline-none focus:border-emerald-600"
                />
              </div>

              {/* Conditional Fields: Qolalka ama Cabbirka Dhulka */}
              {form.propertyCategory !== "land" ? (
                <>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1">
                      Tirada Qolalka
                    </label>
                    <input
                      type="number"
                      value={form.bedrooms}
                      onChange={(e) =>
                        setForm({ ...form, bedrooms: e.target.value })
                      }
                      placeholder="4"
                      className="w-full border border-slate-300 p-3 rounded-xl text-sm outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1">
                      Tirada Suuliyada
                    </label>
                    <input
                      type="number"
                      value={form.bathrooms}
                      onChange={(e) =>
                        setForm({ ...form, bathrooms: e.target.value })
                      }
                      placeholder="2"
                      className="w-full border border-slate-300 p-3 rounded-xl text-sm outline-none"
                    />
                  </div>
                </>
              ) : (
                <div className="md:col-span-2">
                  <label className="block text-sm font-semibold text-slate-700 mb-1">
                    Cabbirka Dhulka *
                  </label>
                  <input
                    value={form.areaSize}
                    onChange={(e) =>
                      setForm({ ...form, areaSize: e.target.value })
                    }
                    placeholder="Tusaale: 20m x 20m (1 Baloodh)"
                    className={`w-full border p-3 rounded-xl text-sm outline-none ${errors.areaSize ? "border-red-500 bg-red-50/30" : "border-slate-300 focus:border-emerald-600"}`}
                  />
                  {errors.areaSize && (
                    <p className="text-red-600 text-xs mt-1 flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5" /> {errors.areaSize}
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Image Upload & Previews */}
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">
                Sawirrada Hantida (Ugu badnaan 5 sawir) *
              </label>
              <label
                className={`border-2 border-dashed p-6 rounded-2xl flex flex-col items-center justify-center cursor-pointer transition ${errors.images ? "border-red-400 bg-red-50/30" : "border-emerald-300 bg-emerald-50/30 hover:bg-emerald-50"}`}
              >
                <Upload className="w-7 h-7 text-emerald-700 mb-2" />
                <span className="text-sm font-semibold text-emerald-900">
                  Guji halkan si aad u soo doorato sawirro
                </span>
                <span className="text-xs text-slate-500 mt-0.5">
                  PNG, JPG ilaa 5MB
                </span>
                <input
                  type="file"
                  multiple
                  accept="image/*"
                  className="hidden"
                  onChange={handleImageChange}
                />
              </label>
              {errors.images && (
                <p className="text-red-600 text-xs mt-1 flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5" /> {errors.images}
                </p>
              )}

              {previews.length > 0 && (
                <div className="flex gap-3 mt-3 overflow-x-auto">
                  {previews.map((src, idx) => (
                    <img
                      key={idx}
                      src={src}
                      alt="Preview"
                      className="w-20 h-16 object-cover rounded-lg border border-slate-200"
                    />
                  ))}
                </div>
              )}
            </div>

            {/* Description */}
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">
                Faahfaahin Buuxda *
              </label>
              <textarea
                rows="4"
                value={form.description}
                onChange={(e) =>
                  setForm({ ...form, description: e.target.value })
                }
                placeholder="Sharaxaad ka bixi guriga ama dhulka, biyaha, korontada, waddada..."
                className={`w-full border p-3 rounded-xl text-sm outline-none ${errors.description ? "border-red-500 bg-red-50/30" : "border-slate-300 focus:border-emerald-600"}`}
              />
              {errors.description && (
                <p className="text-red-600 text-xs mt-1 flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5" /> {errors.description}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={uploading}
              className="w-full bg-emerald-700 hover:bg-emerald-800 text-white font-bold py-3.5 rounded-xl shadow-md transition disabled:bg-slate-400"
            >
              {uploading
                ? "Sawirrada ayaa la dirayaa, fadlan sug..."
                : "Daabac Hantida"}
            </button>
          </form>
        </div>
      )}

      {/* TAB 2: MY PROPERTIES */}
      {activeTab === "list" && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-5 border-b border-slate-200">
            <h3 className="font-bold text-slate-800">
              Hantida Aad Soo Gelisay ({myProperties.length})
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead className="bg-slate-50 text-slate-600 text-xs uppercase border-b">
                <tr>
                  <th className="p-4">Hantida</th>
                  <th className="p-4">Qiimaha</th>
                  <th className="p-4">Xaafadda</th>
                  <th className="p-4">Xaaladda</th>
                  <th className="p-4 text-right">Tirtir</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {myProperties.map((p) => (
                  <tr key={p._id} className="hover:bg-slate-50">
                    <td className="p-4 flex items-center gap-3">
                      <img
                        src={p.images?.[0] || "https://via.placeholder.com/60"}
                        alt=""
                        className="w-12 h-12 rounded-lg object-cover"
                      />
                      <span className="font-bold text-slate-900">
                        {p.title}
                      </span>
                    </td>
                    <td className="p-4 font-bold text-emerald-700">
                      ${p.price.toLocaleString()}
                    </td>
                    <td className="p-4 text-slate-600">
                      {p.location?.district}
                    </td>
                    <td className="p-4">
                      <span
                        className={`px-2.5 py-1 rounded-full text-xs font-bold uppercase ${
                          p.status === "approved"
                            ? "bg-emerald-100 text-emerald-700"
                            : "bg-amber-100 text-amber-700"
                        }`}
                      >
                        {p.status}
                      </span>
                    </td>
                    <td className="p-4 text-right">
                      <button
                        onClick={() => handleDelete(p._id)}
                        className="p-2 text-red-600 hover:bg-red-50 rounded-lg"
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

      {/* TAB 3: INQUIRIES */}
      {activeTab === "inquiries" && (
        <div className="space-y-4">
          {inquiries.length === 0 ? (
            <div className="bg-white p-10 rounded-2xl border text-center text-slate-500">
              Weli wax codsi ah laguma soo dirin.
            </div>
          ) : (
            inquiries.map((inq) => (
              <div
                key={inq._id}
                className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col sm:flex-row justify-between gap-4"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <p className="font-bold text-slate-900">{inq.user?.name}</p>
                    <span className="text-emerald-700 font-semibold text-sm">
                      ({inq.phone})
                    </span>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-xs font-bold uppercase ${
                        inq.status === "contacted"
                          ? "bg-emerald-100 text-emerald-700"
                          : "bg-amber-100 text-amber-700"
                      }`}
                    >
                      {inq.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Hantida:{" "}
                    <strong className="text-slate-800">
                      {inq.property?.title}
                    </strong>
                  </p>
                  <p className="text-sm text-slate-700 mt-2 bg-slate-50 p-3 rounded-xl border">
                    "{inq.message}"
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {inq.status === "pending" && (
                    <button
                      onClick={() => handleInquiryStatus(inq._id, "contacted")}
                      className="flex items-center gap-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold px-4 py-2.5 rounded-xl"
                    >
                      <CheckCircle2 className="w-4 h-4" /> Waan la hadlay
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </DashboardLayout>
  );
}
