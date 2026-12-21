import { useState, useEffect, useMemo } from "react";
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
  Pencil,
  X,
  ImagePlus,
} from "lucide-react";

const INITIAL_FORM = {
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
};

const MAX_IMAGES = 5;

export default function AgentDashboard() {
  const [activeTab, setActiveTab] = useState("add");
  const [myProperties, setMyProperties] = useState([]);
  const [inquiries, setInquiries] = useState([]);

  const [form, setForm] = useState(INITIAL_FORM);
  const [editingPropertyId, setEditingPropertyId] = useState(null);

  const [existingImages, setExistingImages] = useState([]);
  const [newImages, setNewImages] = useState([]);

  const [uploading, setUploading] = useState(false);
  const [errors, setErrors] = useState({});
  const [pageError, setPageError] = useState("");
  const [processingInquiryId, setProcessingInquiryId] = useState(null);
  const [inquiryActionError, setInquiryActionError] = useState("");
  const [inquiryActionSuccess, setInquiryActionSuccess] = useState("");

  const [processingAvailabilityId, setProcessingAvailabilityId] =
    useState(null);
  const [availabilityMessage, setAvailabilityMessage] = useState({
    type: "",
    text: "",
  });

  const isEditing = Boolean(editingPropertyId);

  // Create and clean up temporary previews for newly selected images.
  const newImagePreviews = useMemo(
    () =>
      newImages.map((file) => ({
        file,
        url: URL.createObjectURL(file),
      })),
    [newImages],
  );

  useEffect(() => {
    return () => {
      newImagePreviews.forEach((preview) => URL.revokeObjectURL(preview.url));
    };
  }, [newImagePreviews]);

  const loadData = async () => {
    try {
      const [propRes, inqRes] = await Promise.all([
        API.get("/properties/agent/my-properties"),
        API.get("/inquiries/agent"),
      ]);

      setMyProperties(propRes.data);
      setInquiries(inqRes.data);
      setPageError("");
    } catch (error) {
      console.error("Failed to load agent dashboard:", error);
      setPageError(
        error.response?.data?.message ||
          "Xogta dashboard-ka lama soo heli karin.",
      );
    }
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
        setPageError("");
      } catch (error) {
        if (!isActive) return;

        console.error("Failed to load agent dashboard:", error);

        setPageError(
          error.response?.data?.message ||
            "Xogta dashboard-ka lama soo heli karin.",
        );
      }
    };

    fetchInitialData();

    return () => {
      isActive = false;
    };
  }, []);

  const resetForm = () => {
    setForm(INITIAL_FORM);
    setEditingPropertyId(null);
    setExistingImages([]);
    setNewImages([]);
    setErrors({});
  };

  const validateForm = () => {
    const newErrors = {};

    if (
      typeof form.title !== "string" ||
      form.title.trim().length < 5 ||
      form.title.trim().length > 120
    ) {
      newErrors.title = "Cinwaanku waa inuu ka koobnaadaa 5 ilaa 120 xaraf.";
    }

    if (
      !form.price ||
      !Number.isFinite(Number(form.price)) ||
      Number(form.price) < 1
    ) {
      newErrors.price = "Fadlan gali qiimo sax ah.";
    }

    if (!form.district || form.district.trim().length < 2) {
      newErrors.district = "Fadlan qor magaca xaafadda.";
    }

    if (
      !form.description ||
      form.description.trim().length < 15 ||
      form.description.trim().length > 5000
    ) {
      newErrors.description =
        "Faahfaahintu waa inay ka koobnaataa 15 ilaa 5000 xaraf.";
    }

    if (form.propertyCategory === "land") {
      if (form.listingType !== "sale") {
        newErrors.listingType = "Dhulka waxaa lagu iibin karaa oo keliya sale.";
      }

      if (!form.areaSize.trim()) {
        newErrors.areaSize = "Fadlan qor cabbirka dhulka.";
      }
    }

    const totalImages = existingImages.length + newImages.length;

    if (totalImages < 1) {
      newErrors.images = "Ugu yaraan hal sawir ayaa loo baahan yahay.";
    }

    if (totalImages > MAX_IMAGES) {
      newErrors.images = "Ugu badnaan 5 sawir ayaa la oggol yahay.";
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const updateField = (field, value) => {
    setForm((current) => ({
      ...current,
      [field]: value,
    }));

    setErrors((current) => ({
      ...current,
      [field]: null,
    }));
  };

  const handleCategoryChange = (category) => {
    setForm((current) => ({
      ...current,
      propertyCategory: category,
      listingType: category === "land" ? "sale" : current.listingType,
    }));

    setErrors((current) => ({
      ...current,
      propertyCategory: null,
      listingType: null,
    }));
  };

  const handleImageChange = (event) => {
    const selectedFiles = Array.from(event.target.files || []);
    event.target.value = "";

    const remainingSlots =
      MAX_IMAGES - existingImages.length - newImages.length;

    if (remainingSlots <= 0) {
      setErrors((current) => ({
        ...current,
        images: "Waxaad gaartay xadka 5 sawir.",
      }));
      return;
    }

    const acceptedFiles = selectedFiles.slice(0, remainingSlots);

    const invalidFiles = acceptedFiles.filter(
      (file) => !["image/jpeg", "image/png", "image/webp"].includes(file.type),
    );

    if (invalidFiles.length > 0) {
      setErrors((current) => ({
        ...current,
        images: "Sawirrada la oggol yahay waa JPG, PNG iyo WebP.",
      }));
      return;
    }

    setNewImages((current) => [...current, ...acceptedFiles]);

    setErrors((current) => ({
      ...current,
      images:
        selectedFiles.length > remainingSlots
          ? "Qaar ka mid ah sawirrada lama darin sababtoo ah xadka 5 sawir."
          : null,
    }));
  };

  const removeNewImage = (index) => {
    setNewImages((current) =>
      current.filter((_, currentIndex) => currentIndex !== index),
    );
  };

  const removeExistingImage = (publicId) => {
    setExistingImages((current) =>
      current.filter((image) => image.publicId !== publicId),
    );
  };

  const startEditing = (property) => {
    const images = Array.isArray(property.images) ? property.images : [];

    const publicIds = Array.isArray(property.imagePublicIds)
      ? property.imagePublicIds
      : [];

    const mappedImages = images.map((url, index) => ({
      url,
      publicId: publicIds[index] || null,
      legacy: !publicIds[index],
    }));

    setExistingImages(mappedImages);
    setNewImages([]);

    setForm({
      title: property.title || "",
      description: property.description || "",
      price: String(property.price ?? ""),
      listingType: property.listingType || "rent",
      propertyCategory: property.propertyCategory || "house",
      district: property.location?.district || "",
      landmark: property.location?.landmark || "",
      bedrooms: String(property.specifications?.bedrooms ?? ""),
      bathrooms: String(property.specifications?.bathrooms ?? ""),
      areaSize: property.specifications?.areaSize || "",
    });

    setEditingPropertyId(property._id);
    setErrors({});
    setActiveTab("add");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleSubmit = async (event) => {
    event.preventDefault();

    if (!validateForm()) return;

    setUploading(true);

    try {
      const formData = new FormData();

      formData.append("title", form.title.trim());
      formData.append("description", form.description.trim());
      formData.append("price", form.price);
      formData.append("listingType", form.listingType);
      formData.append("propertyCategory", form.propertyCategory);

      formData.append(
        "location",
        JSON.stringify({
          district: form.district.trim(),
          landmark: form.landmark.trim(),
        }),
      );

      formData.append(
        "specifications",
        JSON.stringify({
          bedrooms: Number(form.bedrooms) || 0,
          bathrooms: Number(form.bathrooms) || 0,
          areaSize: form.areaSize.trim(),
        }),
      );

      if (isEditing) {
        const retainedPublicIds = existingImages
          .filter((image) => image.publicId)
          .map((image) => image.publicId);

        formData.append(
          "keepImagePublicIds",
          JSON.stringify(retainedPublicIds),
        );
      }

      newImages.forEach((file) => {
        formData.append("images", file);
      });

      if (isEditing) {
        await API.put(`/properties/${editingPropertyId}`, formData, {
          headers: {
            "Content-Type": "multipart/form-data",
          },
        });

        alert(
          "Hantida waa la cusboonaysiiyay. Waxay sugaysaa ansixinta Admin-ka.",
        );
      } else {
        await API.post("/properties", formData, {
          headers: {
            "Content-Type": "multipart/form-data",
          },
        });

        alert(
          "Hantidaada si guul leh ayaa loo diray! Waxay sugaysaa ansixinta Admin-ka.",
        );
      }

      resetForm();
      await loadData();
      setActiveTab("list");
    } catch (error) {
      console.error("Property submission failed:", error);

      alert(
        error.response?.data?.message ||
          "Khalad ayaa dhacay. Fadlan mar kale isku day.",
      );
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (id) => {
    if (!confirm("Ma hubtaa inaad tirtirto hantidan?")) return;

    try {
      await API.delete(`/properties/${id}`);
      await loadData();
      alert("Hantida si guul leh ayaa loo tirtiray.");
    } catch (error) {
      alert(error.response?.data?.message || "Hantida lama tirtiri karin.");
    }
  };

  const handleAvailabilityChange = async (property, availability) => {
    if (property.availability === availability) return;

    setProcessingAvailabilityId(property._id);
    setAvailabilityMessage({ type: "", text: "" });

    try {
      const response = await API.patch(
        `/properties/${property._id}/availability`,
        { availability },
      );

      setMyProperties((currentProperties) =>
        currentProperties.map((currentProperty) =>
          currentProperty._id === property._id
            ? {
                ...currentProperty,
                availability:
                  response.data.property?.availability || availability,
              }
            : currentProperty,
        ),
      );

      setAvailabilityMessage({
        type: "success",
        text: `Availability-ga "${property.title}" si guul leh ayaa loo beddelay "${availability}".`,
      });
    } catch (error) {
      setAvailabilityMessage({
        type: "error",
        text:
          error.response?.data?.message ||
          "Availability-ga lama beddeli karin. Fadlan mar kale isku day.",
      });
    } finally {
      setProcessingAvailabilityId(null);
    }
  };

  const handleInquiryStatus = async (id, status) => {
    setProcessingInquiryId(id);
    setInquiryActionError("");
    setInquiryActionSuccess("");

    try {
      await API.patch(`/inquiries/${id}/status`, { status });

      setInquiries((previousInquiries) =>
        previousInquiries.map((inquiry) =>
          inquiry._id === id ? { ...inquiry, status } : inquiry,
        ),
      );

      setInquiryActionSuccess(
        status === "contacted"
          ? "Inquiry-ga waxaa loo beddelay contacted."
          : "Inquiry-ga si guul leh ayaa loo xiray.",
      );
    } catch (error) {
      setInquiryActionError(
        error.response?.data?.message || "Xaaladda codsiga lama beddeli karin.",
      );
    } finally {
      setProcessingInquiryId(null);
    }
  };

  const pendingInquiries = inquiries.filter(
    (inquiry) => inquiry.status === "pending",
  ).length;

  const menuItems = [
    {
      id: "add",
      label: isEditing ? "Wax ka beddel hantida" : "Soo Geli Hanti Cusub",
      icon: PlusCircle,
    },
    {
      id: "list",
      label: "Hantidayda",
      icon: Building2,
    },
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
      setActiveTab={(tab) => {
        if (isEditing && tab !== "add") {
          resetForm();
        }

        setActiveTab(tab);
      }}
    >
      {pageError && (
        <div className="mb-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {pageError}
        </div>
      )}

      {/* ADD / EDIT PROPERTY */}
      {activeTab === "add" && (
        <div className="max-w-4xl rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="mb-6 flex items-start justify-between gap-4">
            <div>
              <h2 className="mb-1 text-xl font-bold text-slate-900">
                {isEditing
                  ? "Wax ka beddel xogta hantida"
                  : "Diiwaangeli Guri ama Dhul Cusub"}
              </h2>

              <p className="text-sm text-slate-500">
                {isEditing
                  ? "Cusboonaysii xogta hantidaada iyo sawirradeeda."
                  : "Buuxi dhammaan xogta muhiimka ah si macmiilku u helo xog sax ah."}
              </p>
            </div>

            {isEditing && (
              <button
                type="button"
                onClick={() => {
                  resetForm();
                  setActiveTab("list");
                }}
                className="flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50"
              >
                <X className="h-4 w-4" />
                Jooji
              </button>
            )}
          </div>

          <form onSubmit={handleSubmit} noValidate className="space-y-5">
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">
                  Cinwaanka Hantida *
                </label>

                <input
                  value={form.title}
                  onChange={(event) => updateField("title", event.target.value)}
                  placeholder="Tusaale: Guri Villa ah oo 4 qol leh"
                  className={`w-full rounded-xl border p-3 text-sm outline-none ${
                    errors.title
                      ? "border-red-500 bg-red-50/30"
                      : "border-slate-300 focus:border-emerald-600"
                  }`}
                />

                {errors.title && (
                  <p className="mt-1 text-xs text-red-600">{errors.title}</p>
                )}
              </div>

              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">
                  Qiimaha ($) *
                </label>

                <input
                  type="number"
                  min="1"
                  value={form.price}
                  onChange={(event) => updateField("price", event.target.value)}
                  placeholder="Tusaale: 450"
                  className={`w-full rounded-xl border p-3 text-sm outline-none ${
                    errors.price
                      ? "border-red-500 bg-red-50/30"
                      : "border-slate-300 focus:border-emerald-600"
                  }`}
                />

                {errors.price && (
                  <p className="mt-1 text-xs text-red-600">{errors.price}</p>
                )}
              </div>

              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">
                  Ujeedada (Kiro / Iib)
                </label>

                <select
                  value={form.listingType}
                  onChange={(event) =>
                    updateField("listingType", event.target.value)
                  }
                  disabled={form.propertyCategory === "land"}
                  className="w-full rounded-xl border border-slate-300 p-3 text-sm outline-none disabled:bg-slate-100"
                >
                  <option value="rent">Kiro (Rent)</option>
                  <option value="sale">Iib (Sale)</option>
                </select>

                {errors.listingType && (
                  <p className="mt-1 text-xs text-red-600">
                    {errors.listingType}
                  </p>
                )}
              </div>

              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">
                  Nooca Hantida
                </label>

                <select
                  value={form.propertyCategory}
                  onChange={(event) => handleCategoryChange(event.target.value)}
                  className="w-full rounded-xl border border-slate-300 p-3 text-sm outline-none"
                >
                  <option value="house">Guri (House)</option>
                  <option value="land">Dhul (Land)</option>
                  <option value="apartment">Apartment</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">
                  Xaafadda *
                </label>

                <input
                  value={form.district}
                  onChange={(event) =>
                    updateField("district", event.target.value)
                  }
                  placeholder="Tusaale: Jigjiga Yar"
                  className={`w-full rounded-xl border p-3 text-sm outline-none ${
                    errors.district
                      ? "border-red-500 bg-red-50/30"
                      : "border-slate-300 focus:border-emerald-600"
                  }`}
                />

                {errors.district && (
                  <p className="mt-1 text-xs text-red-600">{errors.district}</p>
                )}
              </div>

              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">
                  Meel Caan ah oo u dhow (Landmark)
                </label>

                <input
                  value={form.landmark}
                  onChange={(event) =>
                    updateField("landmark", event.target.value)
                  }
                  placeholder="Tusaale: Agagaarka Masjidka..."
                  className="w-full rounded-xl border border-slate-300 p-3 text-sm outline-none focus:border-emerald-600"
                />
              </div>

              {form.propertyCategory !== "land" ? (
                <>
                  <div>
                    <label className="mb-1 block text-sm font-semibold text-slate-700">
                      Tirada Qolalka
                    </label>

                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={form.bedrooms}
                      onChange={(event) =>
                        updateField("bedrooms", event.target.value)
                      }
                      placeholder="4"
                      className="w-full rounded-xl border border-slate-300 p-3 text-sm outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-sm font-semibold text-slate-700">
                      Tirada Suuliyada
                    </label>

                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={form.bathrooms}
                      onChange={(event) =>
                        updateField("bathrooms", event.target.value)
                      }
                      placeholder="2"
                      className="w-full rounded-xl border border-slate-300 p-3 text-sm outline-none"
                    />
                  </div>
                </>
              ) : (
                <div className="md:col-span-2">
                  <label className="mb-1 block text-sm font-semibold text-slate-700">
                    Cabbirka Dhulka *
                  </label>

                  <input
                    value={form.areaSize}
                    onChange={(event) =>
                      updateField("areaSize", event.target.value)
                    }
                    placeholder="Tusaale: 20m x 20m (1 Baloodh)"
                    className={`w-full rounded-xl border p-3 text-sm outline-none ${
                      errors.areaSize
                        ? "border-red-500 bg-red-50/30"
                        : "border-slate-300 focus:border-emerald-600"
                    }`}
                  />

                  {errors.areaSize && (
                    <p className="mt-1 text-xs text-red-600">
                      {errors.areaSize}
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* EXISTING IMAGES */}
            {isEditing && (
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <label className="text-sm font-semibold text-slate-700">
                    Sawirrada Hadda Jira
                  </label>

                  <span className="text-xs text-slate-500">
                    {existingImages.length} sawir ayaa la hayaa
                  </span>
                </div>

                {existingImages.length === 0 ? (
                  <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">
                    Sawirradii hore waa laga saaray. Waa inaad ku dartaa sawir
                    cusub.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
                    {existingImages.map((image, index) => (
                      <div
                        key={image.publicId || `${image.url}-${index}`}
                        className="relative overflow-hidden rounded-xl border border-slate-200"
                      >
                        <img
                          src={image.url}
                          alt={`Sawirka hantida ${index + 1}`}
                          className="h-24 w-full object-cover"
                        />

                        {image.legacy ? (
                          <span className="block bg-slate-50 px-2 py-1 text-center text-[10px] text-slate-500">
                            Legacy image
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => removeExistingImage(image.publicId)}
                            className="absolute right-1 top-1 rounded-full bg-red-600 p-1.5 text-white shadow hover:bg-red-700"
                            title="Ka saar sawirkan"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <p className="mt-2 text-xs text-slate-500">
                  Sawirrada Legacy-ga ah lama saari karo qaybtaan sababtoo ah
                  lama hayo Cloudinary ID-gooda.
                </p>
              </div>
            )}

            {/* NEW IMAGE UPLOAD */}
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700">
                {isEditing
                  ? "Ku dar Sawirro Cusub"
                  : "Sawirrada Hantida (Ugu badnaan 5 sawir) *"}
              </label>

              <label
                className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-6 transition ${
                  errors.images
                    ? "border-red-400 bg-red-50/30"
                    : "border-emerald-300 bg-emerald-50/30 hover:bg-emerald-50"
                }`}
              >
                <ImagePlus className="mb-2 h-7 w-7 text-emerald-700" />

                <span className="text-sm font-semibold text-emerald-900">
                  Guji halkan si aad u doorato sawirro
                </span>

                <span className="mt-1 text-xs text-slate-500">
                  JPG, PNG ama WebP. Ugu badnaan 5 sawir guud ahaan.
                </span>

                <input
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={handleImageChange}
                  disabled={
                    existingImages.length + newImages.length >= MAX_IMAGES
                  }
                />
              </label>

              {errors.images && (
                <p className="mt-2 flex items-center gap-1 text-xs text-red-600">
                  <AlertCircle className="h-3.5 w-3.5" />
                  {errors.images}
                </p>
              )}

              {newImages.length > 0 && (
                <div className="mt-3">
                  <p className="mb-2 text-xs font-semibold text-slate-600">
                    Sawirrada Cusub ({newImages.length})
                  </p>

                  <div className="flex flex-wrap gap-3">
                    {newImagePreviews.map((preview, index) => (
                      <div
                        key={`${preview.file.name}-${preview.file.lastModified}-${index}`}
                        className="relative h-20 w-24 overflow-hidden rounded-lg border border-slate-200"
                      >
                        <img
                          src={preview.url}
                          alt={preview.file.name}
                          className="h-full w-full object-cover"
                        />

                        <button
                          type="button"
                          onClick={() => removeNewImage(index)}
                          className="absolute right-1 top-1 rounded-full bg-red-600 p-1 text-white"
                          title="Ka saar sawirkan"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* DESCRIPTION */}
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700">
                Faahfaahin Buuxda *
              </label>

              <textarea
                rows="4"
                value={form.description}
                onChange={(event) =>
                  updateField("description", event.target.value)
                }
                placeholder="Sharaxaad ka bixi guriga ama dhulka, biyaha, korontada, waddada..."
                className={`w-full rounded-xl border p-3 text-sm outline-none ${
                  errors.description
                    ? "border-red-500 bg-red-50/30"
                    : "border-slate-300 focus:border-emerald-600"
                }`}
              />

              {errors.description && (
                <p className="mt-1 text-xs text-red-600">
                  {errors.description}
                </p>
              )}
            </div>

            {isEditing && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
                Marka aad kaydiso isbeddelada, hantida waxaa dib loogu celin
                doonaa Pending si Admin-ku u ansixiyo.
              </div>
            )}

            <button
              type="submit"
              disabled={uploading}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 py-3.5 font-bold text-white shadow-md transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-slate-400"
            >
              {uploading ? (
                "Fadlan sug..."
              ) : isEditing ? (
                <>
                  <CheckCircle2 className="h-5 w-5" />
                  Kaydi Isbeddelada
                </>
              ) : (
                <>
                  <Upload className="h-5 w-5" />
                  Daabac Hantida
                </>
              )}
            </button>
          </form>
        </div>
      )}

      {/* MY PROPERTIES */}
      {activeTab === "list" && (
        <div className="space-y-4">
          {availabilityMessage.text && (
            <div
              role={availabilityMessage.type === "error" ? "alert" : "status"}
              className={`rounded-xl border p-4 text-sm ${
                availabilityMessage.type === "success"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-red-200 bg-red-50 text-red-700"
              }`}
            >
              {availabilityMessage.text}
            </div>
          )}

          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-200 p-5">
              <div>
                <h3 className="font-bold text-slate-800">
                  Hantida Aad Soo Gelisay ({myProperties.length})
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Waxaad halkan ka maamuli kartaa hantidaada.
                </p>
              </div>

              <button
                onClick={() => {
                  resetForm();
                  setActiveTab("add");
                }}
                className="flex items-center gap-2 rounded-xl bg-emerald-700 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-800 sm:text-sm"
              >
                <PlusCircle className="h-4 w-4" />
                Hanti Cusub
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="border-b bg-slate-50 text-xs uppercase text-slate-600">
                  <tr>
                    <th className="p-4">Hantida</th>
                    <th className="p-4">Qiimaha</th>
                    <th className="p-4">Xaafadda</th>
                    <th className="p-4">Ansixinta</th>
                    <th className="p-4">Availability</th>
                    <th className="p-4 text-right">Actions</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100">
                  {myProperties.map((property) => (
                    <tr key={property._id} className="hover:bg-slate-50">
                      <td className="p-4">
                        <div className="flex min-w-48 items-center gap-3">
                          <img
                            src={
                              property.images?.[0] ||
                              "https://via.placeholder.com/60"
                            }
                            alt=""
                            className="h-12 w-12 rounded-lg object-cover"
                          />

                          <span className="font-bold text-slate-900">
                            {property.title}
                          </span>
                        </div>
                      </td>

                      <td className="p-4 font-bold text-emerald-700">
                        ${Number(property.price).toLocaleString()}
                      </td>

                      <td className="p-4 text-slate-600">
                        {property.location?.district}
                      </td>

                      <td className="p-4">
                        <div className="space-y-2">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold uppercase ${
                              property.status === "approved"
                                ? "bg-emerald-100 text-emerald-700"
                                : property.status === "rejected"
                                  ? "bg-red-100 text-red-700"
                                  : "bg-amber-100 text-amber-700"
                            }`}
                          >
                            {property.status}
                          </span>

                          {property.status === "rejected" && (
                            <div className="max-w-64 rounded-lg border border-red-200 bg-red-50 p-3">
                              <p className="mb-1 text-xs font-bold text-red-800">
                                Sababta loo diiday:
                              </p>

                              <p className="whitespace-normal break-words text-xs leading-relaxed text-red-700">
                                {property.rejectionReason ||
                                  "Ma jirto sabab la diiwaangeliyay."}
                              </p>
                            </div>
                          )}
                        </div>
                      </td>

                      <td className="p-4">
                        <select
                          value={property.availability || "available"}
                          disabled={processingAvailabilityId === property._id}
                          onChange={(event) =>
                            handleAvailabilityChange(
                              property,
                              event.target.value,
                            )
                          }
                          className="min-w-32 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold capitalize text-slate-700 outline-none transition focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:opacity-60"
                          aria-label={`Beddel availability-ga ${property.title}`}
                        >
                          <option value="available">Available</option>

                          {property.propertyCategory !== "land" && (
                            <option value="rented">Rented</option>
                          )}

                          <option value="sold">Sold</option>
                        </select>

                        {processingAvailabilityId === property._id && (
                          <p className="mt-1 text-xs text-emerald-600">
                            Waa la cusboonaysiinayaa...
                          </p>
                        )}
                      </td>

                      <td className="p-4">
                        <div className="flex justify-end gap-2">
                          <button
                            onClick={() => startEditing(property)}
                            className="rounded-lg p-2 text-blue-600 hover:bg-blue-50"
                            title="Wax ka beddel"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>

                          <button
                            onClick={() => handleDelete(property._id)}
                            className="rounded-lg p-2 text-red-600 hover:bg-red-50"
                            title="Tirtir"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}

                  {myProperties.length === 0 && (
                    <tr>
                      <td
                        colSpan="6"
                        className="p-10 text-center text-slate-500"
                      >
                        Weli wax hanti ah maadan soo gelin.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* INQUIRIES */}
      {/* INQUIRIES */}
      {activeTab === "inquiries" && (
        <div className="space-y-4">
          {inquiryActionError && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700"
            >
              {inquiryActionError}
            </div>
          )}

          {inquiryActionSuccess && (
            <div
              role="status"
              className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700"
            >
              {inquiryActionSuccess}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-bold text-slate-900">
                Codsiyada Macaamiisha ({inquiries.length})
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                Maamul fariimaha ay macaamiishu kaaga soo direen hantidaada.
              </p>
            </div>

            <button
              type="button"
              onClick={loadData}
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50"
            >
              Cusboonaysii
            </button>
          </div>

          {inquiries.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-slate-500">
              <MessageSquare className="mx-auto mb-3 h-9 w-9 text-slate-300" />
              Weli wax codsi ah laguma soo dirin.
            </div>
          ) : (
            inquiries.map((inquiry) => {
              const isProcessing = processingInquiryId === inquiry._id;

              return (
                <article
                  key={inquiry._id}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
                >
                  <div className="flex flex-col justify-between gap-4 sm:flex-row">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-bold text-slate-900">
                          {inquiry.user?.name || "Customer"}
                        </p>

                        <span className="text-sm font-semibold text-emerald-700">
                          {inquiry.phone ||
                            inquiry.user?.phone ||
                            "Phone unavailable"}
                        </span>

                        <span
                          className={`rounded-full px-2.5 py-1 text-xs font-bold uppercase ${
                            inquiry.status === "contacted"
                              ? "bg-sky-100 text-sky-700"
                              : inquiry.status === "closed"
                                ? "bg-slate-100 text-slate-700"
                                : "bg-amber-100 text-amber-700"
                          }`}
                        >
                          {inquiry.status}
                        </span>
                      </div>

                      <p className="mt-2 text-sm text-slate-500">
                        Hantida:{" "}
                        <strong className="text-slate-800">
                          {inquiry.property?.title || "Property unavailable"}
                        </strong>
                      </p>

                      <p className="mt-3 whitespace-pre-line break-words rounded-xl border bg-slate-50 p-3 text-sm text-slate-700">
                        {inquiry.message}
                      </p>

                      <p className="mt-2 text-xs text-slate-400">
                        {inquiry.createdAt
                          ? new Date(inquiry.createdAt).toLocaleString()
                          : "Date unavailable"}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end">
                      {inquiry.status === "pending" && (
                        <button
                          type="button"
                          disabled={isProcessing}
                          onClick={() =>
                            handleInquiryStatus(inquiry._id, "contacted")
                          }
                          className="flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {isProcessing ? (
                            "Waa la sugayaa..."
                          ) : (
                            <>
                              <CheckCircle2 className="h-4 w-4" />
                              Waan la hadlay
                            </>
                          )}
                        </button>
                      )}

                      {inquiry.status === "contacted" && (
                        <button
                          type="button"
                          disabled={isProcessing}
                          onClick={() =>
                            handleInquiryStatus(inquiry._id, "closed")
                          }
                          className="flex items-center gap-1.5 rounded-xl bg-slate-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {isProcessing ? "Waa la sugayaa..." : "Xir codsiga"}
                        </button>
                      )}

                      {inquiry.status === "closed" && (
                        <span className="text-xs font-semibold text-slate-500">
                          Codsigan waa la xiray.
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
    </DashboardLayout>
  );
}
