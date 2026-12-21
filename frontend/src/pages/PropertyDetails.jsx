import { useState, useEffect } from "react";
import { useParams, Link } from "react-router-dom";
import API from "../api/axios";
import { useAuth } from "../context/useAuth";
import { useLanguage } from "../context/useLanguage";
import {
  MapPin,
  Phone,
  User,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  Loader2,
} from "lucide-react";

const DEFAULT_IMAGE =
  "https://images.unsplash.com/photo-1564013799919-ab600027ffc6?auto=format&fit=crop&w=1000&q=80";

const isValidPhone = (value) => {
  if (typeof value !== "string") return false;

  const trimmed = value.trim();
  const digits = trimmed.replace(/\D/g, "");

  return (
    /^[+0-9()\s-]+$/.test(trimmed) && digits.length >= 7 && digits.length <= 15
  );
};

export default function PropertyDetails() {
  const { id } = useParams();
  const { user } = useAuth();
  const { t, language } = useLanguage();

  const [property, setProperty] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [selectedIndex, setSelectedIndex] = useState(0);
  const [message, setMessage] = useState("");
  const [phone, setPhone] = useState("");
  const [sent, setSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [inquiryError, setInquiryError] = useState("");

  useEffect(() => {
    let isActive = true;

    const fetchProperty = async () => {
      setLoading(true);
      setLoadError("");
      setProperty(null);
      setSelectedIndex(0);
      setSent(false);
      setMessage("");
      setPhone("");
      setInquiryError("");

      try {
        const { data } = await API.get(`/properties/${id}`);

        if (isActive) {
          setProperty(data);
        }
      } catch (error) {
        if (isActive) {
          setLoadError(error.response?.data?.message || t("details.loadError"));
        }
      } finally {
        if (isActive) {
          setLoading(false);
        }
      }
    };

    fetchProperty();

    return () => {
      isActive = false;
    };
  }, [id, t]);

  const handleInquiry = async (event) => {
    event.preventDefault();
    setInquiryError("");

    const trimmedMessage = message.trim();
    const trimmedPhone = phone.trim();

    if (trimmedMessage.length < 10 || trimmedMessage.length > 1000) {
      setInquiryError(t("details.inquiryLength"));
      return;
    }

    if (trimmedPhone && !isValidPhone(trimmedPhone)) {
      setInquiryError(t("details.phoneInvalid"));
      return;
    }

    setSubmitting(true);

    try {
      await API.post("/inquiries", {
        propertyId: id,
        message: trimmedMessage,
        ...(trimmedPhone ? { phone: trimmedPhone } : {}),
      });

      setSent(true);
      setMessage("");
    } catch (error) {
      setInquiryError(
        error.response?.data?.message || t("details.inquiryError"),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const images =
    Array.isArray(property?.images) && property.images.length > 0
      ? property.images
      : [DEFAULT_IMAGE];

  const nextImage = () => {
    setSelectedIndex((previous) => (previous + 1) % images.length);
  };

  const previousImage = () => {
    setSelectedIndex(
      (previous) => (previous - 1 + images.length) % images.length,
    );
  };

  const formatWhatsAppNumber = (rawPhone) => {
    if (!rawPhone || typeof rawPhone !== "string") return "";

    let cleaned = rawPhone.replace(/\D/g, "");

    if (cleaned.startsWith("0")) {
      cleaned = `252${cleaned.slice(1)}`;
    } else if (!cleaned.startsWith("252")) {
      cleaned = `252${cleaned}`;
    }

    return cleaned;
  };

  if (loading) {
    return (
      <div className="flex min-h-[50vh] flex-col items-center justify-center p-10 text-center">
        <Loader2 className="h-8 w-8 animate-spin text-emerald-600" />
        <p className="mt-3 text-sm text-slate-500">{t("details.loading")}</p>
      </div>
    );
  }

  if (loadError || !property) {
    return (
      <div className="mx-auto max-w-2xl p-10 text-center">
        <AlertCircle className="mx-auto h-10 w-10 text-red-500" />

        <h2 className="mt-4 text-xl font-bold text-slate-900">
          {t("details.notFound")}
        </h2>

        <p className="mt-2 text-sm text-red-600">
          {loadError || t("details.notFoundDescription")}
        </p>

        <Link
          to="/"
          className="mt-5 inline-block rounded-xl bg-emerald-700 px-5 py-2.5 font-semibold text-white hover:bg-emerald-800"
        >
          {t("details.backHome")}
        </Link>
      </div>
    );
  }

  const whatsappPhone = formatWhatsAppNumber(property.agent?.phone);

  const whatsappMessage = encodeURIComponent(
    language === "en"
      ? `Hello ${property.agent?.name || "Agent"}, I found this property on Hantiraad: "${property.title}" (${property.location?.district || ""}) priced at $${(Number(property.price) || 0).toLocaleString()}. Could you please provide more information?`
      : `Asc ${property.agent?.name || "Dilaal"}, waxaan ka arkay Hantiraad: "${property.title}" (${property.location?.district || ""}) oo qiimihiisu yahay $${(Number(property.price) || 0).toLocaleString()}. Ma heli karaa faahfaahin dheeraad ah?`,
  );

  const whatsappUrl = `https://wa.me/${whatsappPhone}?text=${whatsappMessage}`;

  const canSubmitInquiry =
    user?.role === "user" &&
    property.status === "approved" &&
    property.availability === "available";

  const isUnavailable =
    property.status !== "approved" || property.availability !== "available";

  const categoryLabels = {
    house: t("propertyCard.house"),
    apartment: t("propertyCard.apartment"),
    land: t("propertyCard.land"),
  };

  const categoryLabel =
    categoryLabels[property.propertyCategory] ||
    property.propertyCategory ||
    "—";

  return (
    <div className="mx-auto grid max-w-6xl grid-cols-1 gap-8 px-4 py-10 lg:grid-cols-3">
      <div className="rounded-xl border bg-white p-6 shadow-sm lg:col-span-2">
        <div className="group relative mb-4">
          <img
            src={images[selectedIndex]}
            alt={property.title || "Property image"}
            className="h-96 w-full rounded-xl object-cover"
          />

          {images.length > 1 && (
            <>
              <button
                type="button"
                onClick={previousImage}
                aria-label={t("details.previousImage")}
                className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-black/50 p-2 text-white transition hover:bg-black/75"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>

              <button
                type="button"
                onClick={nextImage}
                aria-label={t("details.nextImage")}
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-black/50 p-2 text-white transition hover:bg-black/75"
              >
                <ChevronRight className="h-5 w-5" />
              </button>

              <span className="absolute bottom-3 right-3 rounded-full bg-black/65 px-3 py-1 text-xs text-white">
                {selectedIndex + 1} / {images.length}
              </span>
            </>
          )}
        </div>

        {images.length > 1 && (
          <div className="mb-6 flex gap-3 overflow-x-auto pb-2">
            {images.map((image, index) => (
              <button
                type="button"
                key={`${image}-${index}`}
                onClick={() => setSelectedIndex(index)}
                aria-label={`${t("details.chooseImage")} ${index + 1}`}
                aria-pressed={selectedIndex === index}
                className={`h-16 w-20 flex-shrink-0 overflow-hidden rounded-lg border-2 transition ${
                  selectedIndex === index
                    ? "border-emerald-600 ring-2 ring-emerald-200"
                    : "border-transparent opacity-65 hover:opacity-100"
                }`}
              >
                <img
                  src={image}
                  alt={`${t("details.chooseImage")} ${index + 1}`}
                  className="h-full w-full object-cover"
                />
              </button>
            ))}
          </div>
        )}

        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-3xl font-bold text-gray-900">{property.title}</h1>

          <span className="text-2xl font-extrabold text-emerald-700">
            ${(Number(property.price) || 0).toLocaleString()}
          </span>
        </div>

        <p className="mb-6 flex items-center text-gray-600">
          <MapPin className="mr-1 h-5 w-5 text-emerald-600" />
          {property.location?.district || t("details.locationUnknown")}
          {property.location?.landmark && ` - (${property.location.landmark})`}
        </p>

        <div className="mb-6 grid grid-cols-3 gap-4 rounded-xl bg-gray-50 p-4 text-center">
          <div>
            <p className="text-xs text-gray-500">{t("details.type")}</p>
            <p className="font-bold capitalize">{categoryLabel}</p>
          </div>

          <div>
            <p className="text-xs text-gray-500">{t("details.roomsOrArea")}</p>
            <p className="font-bold">
              {property.propertyCategory === "land"
                ? property.specifications?.areaSize || "—"
                : `${property.specifications?.bedrooms ?? 0} ${t("details.room")}`}
            </p>
          </div>

          <div>
            <p className="text-xs text-gray-500">{t("details.purpose")}</p>
            <p className="font-bold">
              {property.listingType === "rent"
                ? t("details.rent")
                : t("details.sale")}
            </p>
          </div>
        </div>

        <h3 className="mb-2 text-lg font-bold">{t("details.description")}</h3>

        <p className="whitespace-pre-line leading-relaxed text-gray-700">
          {property.description}
        </p>
      </div>

      <div className="h-fit rounded-xl border bg-white p-6 shadow-sm">
        <h3 className="mb-4 border-b pb-3 text-xl font-bold">
          {t("details.contactSeller")}
        </h3>

        <div className="mb-4 flex items-center gap-3">
          <div className="rounded-full bg-emerald-100 p-3 text-emerald-700">
            <User className="h-6 w-6" />
          </div>

          <div>
            <p className="font-bold text-gray-800">
              {property.agent?.name || t("details.agent")}
            </p>

            <p className="flex items-center gap-1 text-sm text-gray-500">
              <Phone className="h-3.5 w-3.5" />
              {property.agent?.phone || t("details.noPhone")}
            </p>
          </div>
        </div>

        {whatsappPhone && (
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mb-5 flex w-full items-center justify-center gap-2 rounded-lg bg-[#25D366] px-4 py-2.5 font-bold text-white shadow-sm transition hover:bg-[#1ebe5d]"
          >
            <svg
              className="h-5 w-5 fill-current"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path d="M12.031 6.172c-3.181 0-5.767 2.586-5.768 5.766-.001 1.298.38 2.27 1.019 3.287l-.582 2.128 2.182-.573c.978.58 1.911.928 3.145.929 3.178 0 5.767-2.587 5.768-5.766.001-3.187-2.575-5.77-5.764-5.771zm3.392 8.244c-.144.405-.837.774-1.17.824-.299.045-.677.063-1.092-.069-.252-.08-.575-.187-.988-.365-1.739-.751-2.874-2.502-2.961-2.617-.087-.116-.708-.94-.708-1.793s.448-1.273.607-1.446c.159-.173.346-.217.462-.217l.332.006c.106.005.249-.04.39.298.144.347.491 1.2.534 1.287.043.087.072.188.014.304-.058.116-.087.188-.173.289l-.26.304c-.087.086-.177.18-.076.354.101.174.449.741.964 1.201.662.591 1.221.774 1.394.86s.274.072.376-.043c.101-.116.433-.506.549-.68.116-.173.231-.145.39-.087s1.011.477 1.184.564.289.13.332.202c.045.072.045.419-.1.824z" />
            </svg>

            <span>{t("details.whatsapp")}</span>
          </a>
        )}

        <div className="relative mb-4 flex items-center py-2">
          <div className="flex-grow border-t border-gray-200" />

          <span className="mx-3 flex-shrink text-xs uppercase text-gray-400">
            {t("details.sendMessage")}
          </span>

          <div className="flex-grow border-t border-gray-200" />
        </div>

        {sent ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-lg bg-emerald-50 p-4 text-emerald-800"
          >
            <CheckCircle className="mt-0.5 h-5 w-5 flex-shrink-0" />

            <p className="text-sm">{t("details.sent")}</p>
          </div>
        ) : canSubmitInquiry ? (
          <form onSubmit={handleInquiry} className="space-y-3">
            <div>
              <label
                htmlFor="inquiry-phone"
                className="mb-1 block text-sm font-semibold text-slate-700"
              >
                {t("details.yourPhone")}
              </label>

              <input
                id="inquiry-phone"
                type="tel"
                required
                maxLength={30}
                placeholder={t("details.phonePlaceholder")}
                className="w-full rounded-lg border p-2.5 outline-none focus:border-emerald-600"
                value={phone || user?.phone || ""}
                onChange={(event) => setPhone(event.target.value)}
                disabled={submitting}
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label
                  htmlFor="inquiry-message"
                  className="text-sm font-semibold text-slate-700"
                >
                  {t("details.yourMessage")}
                </label>

                <span className="text-xs text-slate-400">
                  {message.trim().length}/1000
                </span>
              </div>

              <textarea
                id="inquiry-message"
                rows={4}
                required
                minLength={10}
                maxLength={1000}
                placeholder={t("details.messagePlaceholder")}
                className="w-full rounded-lg border p-2.5 outline-none focus:border-emerald-600"
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                disabled={submitting}
              />

              <p className="mt-1 text-xs text-slate-500">
                {t("details.messageMin")}
              </p>
            </div>

            {inquiryError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                {inquiryError}
              </div>
            )}

            <button
              type="submit"
              disabled={
                submitting ||
                message.trim().length < 10 ||
                message.trim().length > 1000
              }
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 py-2.5 font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}

              {submitting ? t("details.sending") : t("details.sendInquiry")}
            </button>
          </form>
        ) : isUnavailable ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
            {t("details.unavailable")}
          </div>
        ) : user ? (
          <div className="rounded-lg bg-slate-50 p-4 text-center text-sm text-slate-600">
            {t("details.customerOnly")}
          </div>
        ) : (
          <div className="rounded-lg bg-gray-50 p-4 text-center">
            <p className="mb-3 text-sm text-gray-600">
              {t("details.loginRequired")}
            </p>

            <Link
              to="/login"
              className="inline-block rounded-lg bg-emerald-600 px-4 py-2 font-medium text-white"
            >
              {t("details.loginNow")}
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
