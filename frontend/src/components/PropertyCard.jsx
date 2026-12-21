import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { MapPin, BedDouble, Bath, Maximize, Heart } from "lucide-react";

import { useAuth } from "../context/useAuth";
import { useFavorites } from "../context/useFavorites";

export default function PropertyCard({ property }) {
  const { user } = useAuth();
  const { isFavorite, toggleFavorite } = useFavorites();

  const navigate = useNavigate();

  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const defaultImg =
    "https://images.unsplash.com/photo-1564013799919-ab600027ffc6?auto=format&fit=crop&w=800&q=80";

  const saved = isFavorite(property._id);
  const isCustomer = user?.role === "user";

  const isApproved = property.status === "approved";
  const isAvailable = property.availability === "available";
  const canOpenDetails = isApproved && isAvailable;

  const availabilityLabel =
    property.availability === "sold"
      ? "Waa la iibiyey"
      : property.availability === "rented"
        ? "Waa la kiraystay"
        : !isApproved
          ? "Ansixin ma helin"
          : "";

  const handleFavorite = async () => {
    if (!user) {
      navigate("/login");
      return;
    }

    if (!isCustomer || saving) return;

    setSaving(true);
    setErrorMessage("");

    try {
      await toggleFavorite(property);
    } catch (error) {
      setErrorMessage(
        error.response?.data?.message ||
          "Favorites lama cusboonaysiin karin. Fadlan isku day mar kale.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="overflow-hidden rounded-xl border bg-white shadow-sm transition hover:shadow-md">
      <div className="relative h-52">
        <img
          src={property.images?.[0] || defaultImg}
          alt={property.title || "Property"}
          className="h-full w-full object-cover"
        />

        <span
          className={`absolute left-3 top-3 rounded-full px-3 py-1 text-xs font-bold uppercase text-white ${
            property.listingType === "rent" ? "bg-blue-600" : "bg-emerald-600"
          }`}
        >
          {property.listingType === "rent" ? "Kiro" : "Iib"}
        </span>

        <span className="absolute right-3 top-3 rounded-md bg-gray-900/75 px-2.5 py-1 text-xs capitalize text-white">
          {property.propertyCategory === "house"
            ? "Guri"
            : property.propertyCategory === "land"
              ? "Dhul"
              : "Apartment"}
        </span>

        {availabilityLabel && (
          <span
            className={`absolute bottom-3 left-3 rounded-md px-3 py-1.5 text-xs font-bold text-white shadow ${
              property.availability === "sold"
                ? "bg-red-600"
                : property.availability === "rented"
                  ? "bg-amber-600"
                  : "bg-slate-700"
            }`}
          >
            {availabilityLabel}
          </span>
        )}

        {isCustomer && (
          <button
            type="button"
            onClick={handleFavorite}
            disabled={saving}
            aria-label={saved ? "Ka saar Favorites" : "Ku dar Favorites"}
            aria-pressed={saved}
            title={saved ? "Ka saar Favorites" : "Ku dar Favorites"}
            className={`absolute bottom-3 right-3 flex h-10 w-10 items-center justify-center rounded-full shadow-md transition disabled:cursor-not-allowed disabled:opacity-60 ${
              saved
                ? "bg-rose-600 text-white hover:bg-rose-700"
                : "bg-white/95 text-gray-700 hover:bg-white hover:text-rose-600"
            }`}
          >
            <Heart className={`h-5 w-5 ${saved ? "fill-current" : ""}`} />
          </button>
        )}
      </div>

      <div className="p-4">
        <h3 className="mb-1 line-clamp-1 text-lg font-bold text-gray-800">
          {property.title}
        </h3>

        <p className="mb-2 text-xl font-extrabold text-emerald-700">
          ${Number(property.price || 0).toLocaleString()}{" "}
          {property.listingType === "rent" && (
            <span className="text-xs font-normal text-gray-500">/ bishii</span>
          )}
        </p>

        <div className="mb-3 flex items-center text-sm text-gray-500">
          <MapPin className="mr-1 h-4 w-4 text-emerald-600" />
          <span>{property.location?.district || "Goobta lama sheegin"}</span>
        </div>

        <div className="mb-4 flex items-center justify-between border-t pt-3 text-xs text-gray-600">
          {property.propertyCategory !== "land" ? (
            <>
              <span className="flex items-center gap-1">
                <BedDouble className="h-4 w-4" />
                {property.specifications?.bedrooms || 0} Qol
              </span>

              <span className="flex items-center gap-1">
                <Bath className="h-4 w-4" />
                {property.specifications?.bathrooms || 0} Suuli
              </span>
            </>
          ) : (
            <span className="flex items-center gap-1">
              <Maximize className="h-4 w-4" />
              Cabbirka: {property.specifications?.areaSize || "N/A"}
            </span>
          )}
        </div>

        {errorMessage && (
          <p className="mb-3 text-xs text-red-600" role="alert">
            {errorMessage}
          </p>
        )}

        {canOpenDetails ? (
          <Link
            to={`/property/${property._id}`}
            className="block w-full rounded-lg bg-gray-900 py-2 text-center font-medium text-white transition hover:bg-emerald-700"
          >
            Faahfaahin & Dalbo
          </Link>
        ) : (
          <div className="rounded-lg bg-slate-100 px-3 py-2 text-center text-sm font-semibold text-slate-600">
            {availabilityLabel || "Hantidan hadda lama heli karo"}
          </div>
        )}
      </div>
    </div>
  );
}
