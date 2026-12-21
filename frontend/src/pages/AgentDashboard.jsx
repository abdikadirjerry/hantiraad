import { useState, useEffect, useMemo } from "react";
import API from "../api/axios";
import DashboardLayout from "../components/DashboardLayout";
import { useLanguage } from "../context/useLanguage";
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
  const { language } = useLanguage();
  const isEnglish = language === "en";

  const tr = (somali, english) => (isEnglish ? english : somali);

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

  const newImagePreviews = useMemo(
    () =>
      newImages.map((file) => ({
        file,
        url: URL.createObjectURL(file),
      })),
    [newImages],
  );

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
            (language === "en"
              ? "Dashboard data could not be loaded."
              : "Xogta dashboard-ka lama soo heli karin."),
        );
      }
    };

    fetchInitialData();

    return () => {
      isActive = false;
    };
  }, [language]);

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
          tr(
            "Xogta dashboard-ka lama soo heli karin.",
            "Dashboard data could not be loaded.",
          ),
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
            (language === "en"
              ? "Dashboard data could not be loaded."
              : "Xogta dashboard-ka lama soo heli karin."),
        );
      }
    };

    fetchInitialData();

    return () => {
      isActive = false;
    };
  }, [language]);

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
      newErrors.title = tr(
        "Cinwaanku waa inuu ka koobnaadaa 5 ilaa 120 xaraf.",
        "Title must contain between 5 and 120 characters.",
      );
    }

    if (
      !form.price ||
      !Number.isFinite(Number(form.price)) ||
      Number(form.price) < 1
    ) {
      newErrors.price = tr(
        "Fadlan gali qiimo sax ah.",
        "Please enter a valid price.",
      );
    }

    if (!form.district || form.district.trim().length < 2) {
      newErrors.district = tr(
        "Fadlan qor magaca xaafadda.",
        "Please enter the district name.",
      );
    }

    if (
      !form.description ||
      form.description.trim().length < 15 ||
      form.description.trim().length > 5000
    ) {
      newErrors.description = tr(
        "Faahfaahintu waa inay ka koobnaataa 15 ilaa 5000 xaraf.",
        "Description must contain between 15 and 5,000 characters.",
      );
    }

    if (form.propertyCategory === "land") {
      if (form.listingType !== "sale") {
        newErrors.listingType = tr(
          "Dhulka waxaa lagu iibin karaa oo keliya sale.",
          "Land can only be listed for sale.",
        );
      }

      if (!form.areaSize.trim()) {
        newErrors.areaSize = tr(
          "Fadlan qor cabbirka dhulka.",
          "Please enter the land area.",
        );
      }
    }

    const totalImages = existingImages.length + newImages.length;

    if (totalImages < 1) {
      newErrors.images = tr(
        "Ugu yaraan hal sawir ayaa loo baahan yahay.",
        "At least one image is required.",
      );
    }

    if (totalImages > MAX_IMAGES) {
      newErrors.images = tr(
        "Ugu badnaan 5 sawir ayaa la oggol yahay.",
        "A maximum of 5 images is allowed.",
      );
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
        images: tr(
          "Waxaad gaartay xadka 5 sawir.",
          "You have reached the 5-image limit.",
        ),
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
        images: tr(
          "Sawirrada la oggol yahay waa JPG, PNG iyo WebP.",
          "Allowed image formats are JPG, PNG, and WebP.",
        ),
      }));
      return;
    }

    setNewImages((current) => [...current, ...acceptedFiles]);

    setErrors((current) => ({
      ...current,
      images:
        selectedFiles.length > remainingSlots
          ? tr(
              "Qaar ka mid ah sawirrada lama darin sababtoo ah xadka 5 sawir.",
              "Some images were not added because the limit is 5 images.",
            )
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
          tr(
            "Hantida waa la cusboonaysiiyay. Waxay sugaysaa ansixinta Admin-ka.",
            "Property updated successfully. It is waiting for admin approval.",
          ),
        );
      } else {
        await API.post("/properties", formData, {
          headers: {
            "Content-Type": "multipart/form-data",
          },
        });

        alert(
          tr(
            "Hantidaada si guul leh ayaa loo diray! Waxay sugaysaa ansixinta Admin-ka.",
            "Your property was submitted successfully! It is waiting for admin approval.",
          ),
        );
      }

      resetForm();
      await loadData();
      setActiveTab("list");
    } catch (error) {
      console.error("Property submission failed:", error);

      alert(
        error.response?.data?.message ||
          tr(
            "Khalad ayaa dhacay. Fadlan mar kale isku day.",
            "Something went wrong. Please try again.",
          ),
      );
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (id) => {
    if (
      !confirm(
        tr(
          "Ma hubtaa inaad tirtirto hantidan?",
          "Are you sure you want to delete this property?",
        ),
      )
    )
      return;

    try {
      await API.delete(`/properties/${id}`);
      await loadData();
      alert(
        tr(
          "Hantida si guul leh ayaa loo tirtiray.",
          "Property deleted successfully.",
        ),
      );
    } catch (error) {
      alert(
        error.response?.data?.message ||
          tr(
            "Hantida lama tirtiri karin.",
            "The property could not be deleted.",
          ),
      );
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

      const availabilityLabel = {
        available: tr("La heli karo", "Available"),
        rented: tr("La kireeyay", "Rented"),
        sold: tr("La iibiyay", "Sold"),
      };

      setAvailabilityMessage({
        type: "success",
        text: tr(
          `Xaaladda "${property.title}" si guul leh ayaa loogu beddelay "${availabilityLabel[availability] || availability}".`,
          `"${property.title}" availability was successfully changed to "${availabilityLabel[availability] || availability}".`,
        ),
      });
    } catch (error) {
      setAvailabilityMessage({
        type: "error",
        text:
          error.response?.data?.message ||
          tr(
            "Xaaladda hantida lama beddeli karin. Fadlan mar kale isku day.",
            "Property availability could not be updated. Please try again.",
          ),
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
          ? tr(
              "Codsiga waxaa loo beddelay in lala xiriiray macmiilka.",
              "Inquiry status changed to contacted.",
            )
          : tr(
              "Codsiga si guul leh ayaa loo xiray.",
              "Inquiry closed successfully.",
            ),
      );
    } catch (error) {
      setInquiryActionError(
        error.response?.data?.message ||
          tr(
            "Xaaladda codsiga lama beddeli karin.",
            "Inquiry status could not be updated.",
          ),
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
      label: isEditing
        ? tr("Wax ka beddel hantida", "Edit Property")
        : tr("Soo Geli Hanti Cusub", "Add New Property"),
      icon: PlusCircle,
    },
    {
      id: "list",
      label: tr("Hantidayda", "My Properties"),
      icon: Building2,
    },
    {
      id: "inquiries",
      label: tr("Codsiyada Macaamiisha", "Customer Inquiries"),
      icon: MessageSquare,
      badge: pendingInquiries,
    },
  ];

  const getStatusLabel = (status) => {
    const labels = {
      pending: tr("Sugaya", "Pending"),
      approved: tr("La ansixiyay", "Approved"),
      rejected: tr("La diiday", "Rejected"),
      contacted: tr("Lala xiriiray", "Contacted"),
      closed: tr("La xiray", "Closed"),
    };

    return labels[status] || status;
  };

  return (
    <DashboardLayout
      title={tr("Xarunta Dilaalka", "Agent Dashboard")}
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
                  ? tr("Wax ka beddel xogta hantida", "Edit Property Details")
                  : tr(
                      "Diiwaangeli Guri ama Dhul Cusub",
                      "Register a New Property",
                    )}
              </h2>

              <p className="text-sm text-slate-500">
                {isEditing
                  ? tr(
                      "Cusboonaysii xogta hantidaada iyo sawirradeeda.",
                      "Update your property details and images.",
                    )
                  : tr(
                      "Buuxi dhammaan xogta muhiimka ah si macmiilku u helo xog sax ah.",
                      "Complete all important details so customers receive accurate information.",
                    )}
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
                {tr("Jooji", "Cancel")}
              </button>
            )}
          </div>

          <form onSubmit={handleSubmit} noValidate className="space-y-5">
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">
                  {tr("Cinwaanka Hantida *", "Property Title *")}
                </label>

                <input
                  value={form.title}
                  onChange={(event) => updateField("title", event.target.value)}
                  placeholder={tr(
                    "Tusaale: Guri Villa ah oo 4 qol leh",
                    "Example: Four-bedroom villa",
                  )}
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
                  {tr("Qiimaha ($) *", "Price ($) *")}
                </label>

                <input
                  type="number"
                  min="1"
                  value={form.price}
                  onChange={(event) => updateField("price", event.target.value)}
                  placeholder="450"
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
                  {tr("Ujeedada (Kiro / Iib)", "Listing Purpose (Rent / Sale)")}
                </label>

                <select
                  value={form.listingType}
                  onChange={(event) =>
                    updateField("listingType", event.target.value)
                  }
                  disabled={form.propertyCategory === "land"}
                  className="w-full rounded-xl border border-slate-300 p-3 text-sm outline-none disabled:bg-slate-100"
                >
                  <option value="rent">{tr("Kiro", "Rent")}</option>
                  <option value="sale">{tr("Iib", "Sale")}</option>
                </select>

                {errors.listingType && (
                  <p className="mt-1 text-xs text-red-600">
                    {errors.listingType}
                  </p>
                )}
              </div>

              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">
                  {tr("Nooca Hantida", "Property Category")}
                </label>

                <select
                  value={form.propertyCategory}
                  onChange={(event) => handleCategoryChange(event.target.value)}
                  className="w-full rounded-xl border border-slate-300 p-3 text-sm outline-none"
                >
                  <option value="house">{tr("Guri", "House")}</option>
                  <option value="land">{tr("Dhul", "Land")}</option>
                  <option value="apartment">
                    {tr("Apartment", "Apartment")}
                  </option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">
                  {tr("Xaafadda *", "District *")}
                </label>

                <input
                  value={form.district}
                  onChange={(event) =>
                    updateField("district", event.target.value)
                  }
                  placeholder={tr(
                    "Tusaale: Jigjiga Yar",
                    "Example: Jigjiga Yar",
                  )}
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
                  {tr("Meel Caan ah oo u dhow (Landmark)", "Nearby Landmark")}
                </label>

                <input
                  value={form.landmark}
                  onChange={(event) =>
                    updateField("landmark", event.target.value)
                  }
                  placeholder={tr(
                    "Tusaale: Agagaarka Masjidka...",
                    "Example: Near the mosque...",
                  )}
                  className="w-full rounded-xl border border-slate-300 p-3 text-sm outline-none focus:border-emerald-600"
                />
              </div>

              {form.propertyCategory !== "land" ? (
                <>
                  <div>
                    <label className="mb-1 block text-sm font-semibold text-slate-700">
                      {tr("Tirada Qolalka", "Bedrooms")}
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
                      {tr("Tirada Suuliyada", "Bathrooms")}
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
                    {tr("Cabbirka Dhulka *", "Land Area *")}
                  </label>

                  <input
                    value={form.areaSize}
                    onChange={(event) =>
                      updateField("areaSize", event.target.value)
                    }
                    placeholder={tr(
                      "Tusaale: 20m x 20m (1 Baloodh)",
                      "Example: 20m x 20m (one plot)",
                    )}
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
                    {tr("Sawirrada Hadda Jira", "Existing Images")}
                  </label>

                  <span className="text-xs text-slate-500">
                    {existingImages.length}{" "}
                    {tr("sawir ayaa la hayaa", "images retained")}
                  </span>
                </div>

                {existingImages.length === 0 ? (
                  <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">
                    {tr(
                      "Sawirradii hore waa laga saaray. Waa inaad ku dartaa sawir cusub.",
                      "Previous images have been removed. You must add a new image.",
                    )}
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
                          alt={`${tr("Sawirka hantida", "Property image")} ${index + 1}`}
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
                            title={tr("Ka saar sawirkan", "Remove this image")}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <p className="mt-2 text-xs text-slate-500">
                  {tr(
                    "Sawirrada Legacy-ga ah lagama saari karo qaybtaan sababtoo ah lama hayo Cloudinary ID-gooda.",
                    "Legacy images cannot be removed here because their Cloudinary IDs are unavailable.",
                  )}
                </p>
              </div>
            )}

            {/* NEW IMAGE UPLOAD */}
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700">
                {isEditing
                  ? tr("Ku dar Sawirro Cusub", "Add New Images")
                  : tr(
                      "Sawirrada Hantida (Ugu badnaan 5 sawir) *",
                      "Property Images (Maximum 5) *",
                    )}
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
                  {tr(
                    "Guji halkan si aad u doorato sawirro",
                    "Click here to select images",
                  )}
                </span>

                <span className="mt-1 text-xs text-slate-500">
                  {tr(
                    "JPG, PNG ama WebP. Ugu badnaan 5 sawir guud ahaan.",
                    "JPG, PNG, or WebP. Maximum 5 images in total.",
                  )}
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
                    {tr("Sawirrada Cusub", "New Images")} ({newImages.length})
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
                          title={tr("Ka saar sawirkan", "Remove this image")}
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
                {tr("Faahfaahin Buuxda *", "Full Description *")}
              </label>

              <textarea
                rows="4"
                value={form.description}
                onChange={(event) =>
                  updateField("description", event.target.value)
                }
                placeholder={tr(
                  "Sharaxaad ka bixi guriga ama dhulka, biyaha, korontada, waddada...",
                  "Describe the property, water supply, electricity, road access...",
                )}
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
                {tr(
                  "Marka aad kaydiso isbeddelada, hantida waxaa dib loogu celin doonaa Pending si Admin-ku u ansixiyo.",
                  "After saving your changes, the property will return to Pending status and require admin approval again.",
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={uploading}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 py-3.5 font-bold text-white shadow-md transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-slate-400"
            >
              {uploading ? (
                tr("Fadlan sug...", "Please wait...")
              ) : isEditing ? (
                <>
                  <CheckCircle2 className="h-5 w-5" />
                  {tr("Kaydi Isbeddelada", "Save Changes")}
                </>
              ) : (
                <>
                  <Upload className="h-5 w-5" />
                  {tr("Gudbi Hantida", "Submit Property")}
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
                  {tr("Hantida Aad Soo Gelisay", "Your Listed Properties")} (
                  {myProperties.length})
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  {tr(
                    "Waxaad halkan ka maamuli kartaa hantidaada.",
                    "You can manage your properties here.",
                  )}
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
                {tr("Hanti Cusub", "Add Property")}
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="border-b bg-slate-50 text-xs uppercase text-slate-600">
                  <tr>
                    <th className="p-4">{tr("Hantida", "Property")}</th>
                    <th className="p-4">{tr("Qiimaha", "Price")}</th>
                    <th className="p-4">{tr("Xaafadda", "District")}</th>
                    <th className="p-4">{tr("Ansixinta", "Approval")}</th>
                    <th className="p-4">{tr("Xaaladda", "Availability")}</th>
                    <th className="p-4 text-right">
                      {tr("Hawlaha", "Actions")}
                    </th>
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
                            {getStatusLabel(property.status)}
                          </span>

                          {property.status === "rejected" && (
                            <div className="max-w-64 rounded-lg border border-red-200 bg-red-50 p-3">
                              <p className="mb-1 text-xs font-bold text-red-800">
                                {tr("Sababta loo diiday:", "Rejection reason:")}
                              </p>

                              <p className="whitespace-normal break-words text-xs leading-relaxed text-red-700">
                                {property.rejectionReason ||
                                  tr(
                                    "Ma jirto sabab la diiwaangeliyay.",
                                    "No reason was recorded.",
                                  )}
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
                          aria-label={`${tr("Beddel xaaladda", "Change availability")} ${property.title}`}
                        >
                          <option value="available">
                            {tr("La heli karo", "Available")}
                          </option>

                          {property.propertyCategory !== "land" && (
                            <option value="rented">
                              {tr("La kireeyay", "Rented")}
                            </option>
                          )}

                          <option value="sold">
                            {tr("La iibiyay", "Sold")}
                          </option>
                        </select>

                        {processingAvailabilityId === property._id && (
                          <p className="mt-1 text-xs text-emerald-600">
                            {tr("Waa la cusboonaysiinayaa...", "Updating...")}
                          </p>
                        )}
                      </td>

                      <td className="p-4">
                        <div className="flex justify-end gap-2">
                          <button
                            onClick={() => startEditing(property)}
                            className="rounded-lg p-2 text-blue-600 hover:bg-blue-50"
                            title={tr("Wax ka beddel", "Edit")}
                            aria-label={tr("Wax ka beddel", "Edit")}
                          >
                            <Pencil className="h-4 w-4" />
                          </button>

                          <button
                            onClick={() => handleDelete(property._id)}
                            className="rounded-lg p-2 text-red-600 hover:bg-red-50"
                            title={tr("Tirtir", "Delete")}
                            aria-label={tr("Tirtir", "Delete")}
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
                        {tr(
                          "Weli wax hanti ah maadan soo gelin.",
                          "You have not listed any properties yet.",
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
                {tr("Codsiyada Macaamiisha", "Customer Inquiries")} (
                {inquiries.length})
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                {tr(
                  "Maamul fariimaha ay macaamiishu kaaga soo direen hantidaada.",
                  "Manage messages customers have sent about your properties.",
                )}
              </p>
            </div>

            <button
              type="button"
              onClick={loadData}
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50"
            >
              {tr("Cusboonaysii", "Refresh")}
            </button>
          </div>

          {inquiries.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-slate-500">
              <MessageSquare className="mx-auto mb-3 h-9 w-9 text-slate-300" />
              {tr(
                "Weli wax codsi ah laguma soo dirin.",
                "You have not received any inquiries yet.",
              )}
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
                            tr("Telefoon lama hayo", "Phone unavailable")}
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
                          {getStatusLabel(inquiry.status)}
                        </span>
                      </div>

                      <p className="mt-2 text-sm text-slate-500">
                        {tr("Hantida:", "Property:")}{" "}
                        <strong className="text-slate-800">
                          {inquiry.property?.title ||
                            tr(
                              "Hantida lama heli karo",
                              "Property unavailable",
                            )}
                        </strong>
                      </p>

                      <p className="mt-3 whitespace-pre-line break-words rounded-xl border bg-slate-50 p-3 text-sm text-slate-700">
                        {inquiry.message}
                      </p>

                      <p className="mt-2 text-xs text-slate-400">
                        {inquiry.createdAt
                          ? new Date(inquiry.createdAt).toLocaleString(
                              isEnglish ? "en-US" : "so-SO",
                            )
                          : tr("Taariikh lama hayo", "Date unavailable")}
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
                            tr("Waa la sugayaa...", "Please wait...")
                          ) : (
                            <>
                              <CheckCircle2 className="h-4 w-4" />
                              {tr("Waan la hadlay", "Mark as Contacted")}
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
                          {isProcessing
                            ? tr("Waa la sugayaa...", "Please wait...")
                            : tr("Xir codsiga", "Close Inquiry")}
                        </button>
                      )}

                      {inquiry.status === "closed" && (
                        <span className="text-xs font-semibold text-slate-500">
                          {tr(
                            "Codsigan waa la xiray.",
                            "This inquiry has been closed.",
                          )}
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
