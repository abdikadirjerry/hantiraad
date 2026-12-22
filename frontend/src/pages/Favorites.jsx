import { Link } from "react-router-dom";
import {
  Heart,
  ArrowLeft,
  BookmarkX,
  AlertCircle,
  RefreshCw,
} from "lucide-react";

import PropertyCard from "../components/PropertyCard";
import { useFavorites } from "../context/useFavorites";
import { useLanguage } from "../context/useLanguage";

export default function Favorites() {
  const { favorites, loading, error, refreshFavorites } = useFavorites();
  const { language } = useLanguage();

  const tr = (somali, english) => (language === "en" ? english : somali);

  return (
    <section className="min-h-[70vh] bg-slate-50 py-12">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <div className="mb-2 flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-rose-100 text-rose-600">
                <Heart className="h-6 w-6 fill-current" />
              </div>

              <h1 className="text-2xl font-extrabold text-slate-900 sm:text-3xl">
                {tr("Guryaha aan Keydsaday", "My Saved Properties")}
              </h1>
            </div>

            <p className="text-sm text-slate-500">
              {tr(
                "Halkan waxaad ka arki kartaa guryaha iyo dhulalka aad Favorites ku dartay.",
                "Here you can view the houses and land properties you have added to your favorites.",
              )}
            </p>
          </div>

          <Link
            to="/"
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
          >
            <ArrowLeft className="h-4 w-4" />
            {tr("Ku Noqo Guryaha", "Back to Properties")}
          </Link>
        </div>

        <div className="mb-6 flex items-center justify-between border-b border-slate-200 pb-4">
          <h2 className="font-bold text-slate-800">
            {tr("Hantidaada Keydsan", "Your Saved Properties")}
          </h2>

          <span className="rounded-full bg-rose-50 px-3 py-1 text-sm font-semibold text-rose-700">
            {favorites.length}{" "}
            {tr(
              favorites.length === 1 ? "Hanti" : "Hanti",
              favorites.length === 1 ? "Property" : "Properties",
            )}
          </span>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((item) => (
              <div
                key={item}
                className="animate-pulse overflow-hidden rounded-xl border bg-white"
              >
                <div className="h-52 bg-slate-200" />
                <div className="space-y-3 p-4">
                  <div className="h-5 w-3/4 rounded bg-slate-200" />
                  <div className="h-6 w-1/3 rounded bg-slate-200" />
                  <div className="h-10 rounded bg-slate-200" />
                </div>
              </div>
            ))}
          </div>
        ) : error ? (
          <div
            className="mx-auto max-w-2xl rounded-2xl border border-red-200 bg-white p-10 text-center"
            role="alert"
          >
            <AlertCircle className="mx-auto h-10 w-10 text-red-500" />

            <h3 className="mt-4 text-xl font-bold text-slate-900">
              {tr("Favorites lama soo rari karin", "Unable to load favorites")}
            </h3>

            <p className="mt-2 text-sm leading-6 text-slate-600">{error}</p>

            <button
              type="button"
              onClick={refreshFavorites}
              className="mt-6 inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-6 py-3 text-sm font-bold text-white transition hover:bg-emerald-800"
            >
              <RefreshCw className="h-4 w-4" />
              {tr("Mar kale isku day", "Try Again")}
            </button>
          </div>
        ) : favorites.length === 0 ? (
          <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-10 text-center sm:p-16">
            <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-rose-50 text-rose-500">
              <BookmarkX className="h-8 w-8" />
            </div>

            <h3 className="mb-2 text-xl font-bold text-slate-900">
              {tr("Weli waxba ma keydsan", "No Saved Properties Yet")}
            </h3>

            <p className="mb-6 text-sm leading-6 text-slate-500">
              {tr(
                "Markaad hesho guri ama dhul aad xiisaynayso, taabo calaamadda wadnaha si aad halkan ugu keydsato.",
                "When you find a house or land property you like, click the heart icon to save it here.",
              )}
            </p>

            <Link
              to="/"
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-6 py-3 text-sm font-bold text-white transition hover:bg-emerald-800"
            >
              <Heart className="h-4 w-4" />
              {tr("Baadh Guryaha", "Browse Properties")}
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {favorites.map((property) => (
              <PropertyCard key={property._id} property={property} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
