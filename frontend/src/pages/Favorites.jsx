import { Link } from "react-router-dom";
import { Heart, ArrowLeft, BookmarkX } from "lucide-react";

import PropertyCard from "../components/PropertyCard";
import { useFavorites } from "../context/useFavorites";

export default function Favorites() {
  const { favorites, loading } = useFavorites();

  return (
    <section className="min-h-[70vh] bg-slate-50 py-12">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <div className="w-11 h-11 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center">
                <Heart className="w-6 h-6 fill-current" />
              </div>

              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">
                Guryaha aan Keydsaday
              </h1>
            </div>

            <p className="text-sm text-slate-500">
              Halkan waxaad ka arki kartaa guryaha iyo dhulalka aad Favorites ku
              dartay.
            </p>
          </div>

          <Link
            to="/"
            className="inline-flex items-center justify-center gap-2 bg-white border border-slate-200 text-slate-700 px-4 py-2.5 rounded-xl font-semibold text-sm hover:bg-slate-100 transition"
          >
            <ArrowLeft className="w-4 h-4" />
            Ku Noqo Guryaha
          </Link>
        </div>

        <div className="flex items-center justify-between border-b border-slate-200 pb-4 mb-6">
          <h2 className="font-bold text-slate-800">Hantidaada Keydsan</h2>

          <span className="text-sm font-semibold bg-rose-50 text-rose-700 px-3 py-1 rounded-full">
            {favorites.length} Hanti
          </span>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {[1, 2, 3].map((item) => (
              <div
                key={item}
                className="bg-white rounded-xl border overflow-hidden animate-pulse"
              >
                <div className="h-52 bg-slate-200" />
                <div className="p-4 space-y-3">
                  <div className="h-5 bg-slate-200 rounded w-3/4" />
                  <div className="h-6 bg-slate-200 rounded w-1/3" />
                  <div className="h-10 bg-slate-200 rounded" />
                </div>
              </div>
            ))}
          </div>
        ) : favorites.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-10 sm:p-16 text-center max-w-2xl mx-auto">
            <div className="w-16 h-16 mx-auto rounded-full bg-rose-50 text-rose-500 flex items-center justify-center mb-5">
              <BookmarkX className="w-8 h-8" />
            </div>

            <h3 className="text-xl font-bold text-slate-900 mb-2">
              Weli waxba ma keydsan
            </h3>

            <p className="text-slate-500 text-sm leading-6 mb-6">
              Markaad hesho guri ama dhul aad xiisaynayso, taabo calaamadda
              wadnaha si aad halkan ugu keydsato.
            </p>

            <Link
              to="/"
              className="inline-flex items-center justify-center gap-2 bg-emerald-700 hover:bg-emerald-800 text-white px-6 py-3 rounded-xl font-bold text-sm transition"
            >
              <Heart className="w-4 h-4" />
              Baadh Guryaha
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {favorites.map((property) => (
              <PropertyCard key={property._id} property={property} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
