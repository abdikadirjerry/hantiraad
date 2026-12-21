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
    <div className="bg-white rounded-xl shadow-sm border overflow-hidden hover:shadow-md transition">
      <div className="relative h-52">
        <img
          src={property.images?.[0] || defaultImg}
          alt={property.title}
          className="w-full h-full object-cover"
        />

        <span
          className={`absolute top-3 left-3 px-3 py-1 rounded-full text-xs font-bold uppercase text-white ${
            property.listingType === "rent" ? "bg-blue-600" : "bg-emerald-600"
          }`}
        >
          {property.listingType === "rent" ? "Kiro" : "Iib"}
        </span>

        <span className="absolute top-3 right-3 bg-gray-900/75 text-white px-2.5 py-1 rounded-md text-xs capitalize">
          {property.propertyCategory === "house"
            ? "Guri"
            : property.propertyCategory === "land"
              ? "Dhul"
              : "Apartment"}
        </span>

        {isCustomer && (
          <button
            type="button"
            onClick={handleFavorite}
            disabled={saving}
            aria-label={saved ? "Ka saar Favorites" : "Ku dar Favorites"}
            aria-pressed={saved}
            title={saved ? "Ka saar Favorites" : "Ku dar Favorites"}
            className={`absolute bottom-3 right-3 w-10 h-10 rounded-full flex items-center justify-center shadow-md transition disabled:opacity-60 ${
              saved
                ? "bg-rose-600 text-white hover:bg-rose-700"
                : "bg-white/95 text-gray-700 hover:text-rose-600 hover:bg-white"
            }`}
          >
            <Heart className={`w-5 h-5 ${saved ? "fill-current" : ""}`} />
          </button>
        )}
      </div>

      <div className="p-4">
        <div className="flex justify-between items-start mb-1">
          <h3 className="font-bold text-lg text-gray-800 line-clamp-1">
            {property.title}
          </h3>
        </div>

        <p className="text-emerald-700 font-extrabold text-xl mb-2">
          ${Number(property.price || 0).toLocaleString()}{" "}
          {property.listingType === "rent" && (
            <span className="text-xs font-normal text-gray-500">/ bishii</span>
          )}
        </p>

        <div className="flex items-center text-gray-500 text-sm mb-3">
          <MapPin className="w-4 h-4 mr-1 text-emerald-600" />
          <span>{property.location?.district || "Goobta lama sheegin"}</span>
        </div>

        <div className="flex items-center justify-between text-xs text-gray-600 border-t pt-3 mb-4">
          {property.propertyCategory !== "land" ? (
            <>
              <span className="flex items-center gap-1">
                <BedDouble className="w-4 h-4" />
                {property.specifications?.bedrooms || 0} Qol
              </span>

              <span className="flex items-center gap-1">
                <Bath className="w-4 h-4" />
                {property.specifications?.bathrooms || 0} Suuli
              </span>
            </>
          ) : (
            <span className="flex items-center gap-1">
              <Maximize className="w-4 h-4" />
              Cabbirka: {property.specifications?.areaSize || "N/A"}
            </span>
          )}
        </div>

        {errorMessage && (
          <p className="text-xs text-red-600 mb-3" role="alert">
            {errorMessage}
          </p>
        )}

        <Link
          to={`/property/${property._id}`}
          className="block text-center w-full bg-gray-900 text-white py-2 rounded-lg font-medium hover:bg-emerald-700 transition"
        >
          Faahfaahin & Dalbo
        </Link>
      </div>
    </div>
  );
}
