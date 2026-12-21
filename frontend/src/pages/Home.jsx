import { useState, useEffect } from "react";
import API from "../api/axios";
import PropertyCard from "../components/PropertyCard";
import { useLanguage } from "../context/useLanguage";

import {
  Search,
  Home as HomeIcon,
  Building2,
  ShieldCheck,
  Sparkles,
  RotateCcw,
  MapPin,
  DollarSign,
} from "lucide-react";

export default function Home() {
  const { t } = useLanguage();

  const [properties, setProperties] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeQuickTab, setActiveQuickTab] = useState("all");

  const [filters, setFilters] = useState({
    district: "",
    listingType: "",
    propertyCategory: "",
    maxPrice: "",
  });

  const fetchProperties = async (customFilters = filters) => {
    setLoading(true);

    try {
      const params = new URLSearchParams();

      if (customFilters.district) {
        params.append("district", customFilters.district);
      }

      if (customFilters.listingType) {
        params.append("listingType", customFilters.listingType);
      }

      if (customFilters.propertyCategory) {
        params.append("propertyCategory", customFilters.propertyCategory);
      }

      if (customFilters.maxPrice) {
        params.append("maxPrice", customFilters.maxPrice);
      }

      const { data } = await API.get(`/properties?${params.toString()}`);
      setProperties(data);
    } catch (error) {
      console.error("Could not fetch properties:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let isActive = true;

    const fetchInitialProperties = async () => {
      try {
        const { data } = await API.get("/properties");

        if (!isActive) return;

        setProperties(data);
      } catch (error) {
        console.error("Could not fetch properties:", error);
      } finally {
        if (isActive) {
          setLoading(false);
        }
      }
    };

    fetchInitialProperties();

    return () => {
      isActive = false;
    };
  }, []);

  const handleSearch = (e) => {
    e.preventDefault();
    setActiveQuickTab("custom");
    fetchProperties(filters);
  };

  const handleQuickTab = (tab) => {
    setActiveQuickTab(tab);

    const updated = {
      district: "",
      listingType: "",
      propertyCategory: "",
      maxPrice: "",
    };

    if (tab === "rent") {
      updated.listingType = "rent";
    } else if (tab === "sale_house") {
      updated.listingType = "sale";
      updated.propertyCategory = "house";
    } else if (tab === "land") {
      updated.propertyCategory = "land";
    }

    setFilters(updated);
    fetchProperties(updated);
  };

  const resetFilters = () => {
    const empty = {
      district: "",
      listingType: "",
      propertyCategory: "",
      maxPrice: "",
    };

    setFilters(empty);
    setActiveQuickTab("all");
    fetchProperties(empty);
  };

  return (
    <div className="bg-slate-50">
      <section className="relative overflow-hidden bg-slate-900 text-white">
        <div
          className="absolute inset-0 bg-cover bg-center opacity-25"
          style={{
            backgroundImage:
              "url('https://images.unsplash.com/photo-1600596542815-ffad4c1539a9?auto=format&fit=crop&w=1600&q=80')",
          }}
        />

        <div className="absolute inset-0 bg-gradient-to-b from-slate-900/80 via-slate-900/85 to-slate-900" />

        <div className="relative mx-auto max-w-6xl px-4 pt-16 pb-24 text-center sm:px-6 lg:px-8">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-4 py-1.5 text-xs font-semibold text-emerald-300 sm:text-sm">
            <Sparkles className="h-4 w-4 text-amber-400" />
            <span>{t("home.badge")}</span>
          </div>

          <h1 className="mb-5 text-3xl leading-tight font-extrabold tracking-tight sm:text-5xl lg:text-6xl">
            {t("home.titleStart")}{" "}
            <span className="text-emerald-400">Hantiraad</span>{" "}
            {t("home.titleEnd")}
          </h1>

          <p className="mx-auto mb-10 max-w-2xl text-base text-slate-300 sm:text-lg">
            {t("home.description")}
          </p>

          <form
            onSubmit={handleSearch}
            className="mx-auto grid max-w-5xl grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-3 text-slate-800 shadow-2xl sm:grid-cols-2 sm:p-4 lg:grid-cols-5"
          >
            <div className="relative">
              <MapPin className="absolute top-3.5 left-3.5 h-4 w-4 text-emerald-600" />

              <input
                type="text"
                placeholder={t("home.districtPlaceholder")}
                aria-label={t("home.districtPlaceholder")}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pr-3 pl-10 text-sm outline-none transition focus:border-emerald-600 focus:bg-white"
                value={filters.district}
                onChange={(e) =>
                  setFilters({ ...filters, district: e.target.value })
                }
              />
            </div>

            <select
              aria-label={t("home.allTypes")}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm outline-none transition focus:border-emerald-600 focus:bg-white"
              value={filters.listingType}
              onChange={(e) =>
                setFilters({ ...filters, listingType: e.target.value })
              }
            >
              <option value="">{t("home.allTypes")}</option>
              <option value="rent">{t("home.rent")}</option>
              <option value="sale">{t("home.sale")}</option>
            </select>

            <select
              aria-label={t("home.categoryPlaceholder")}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm outline-none transition focus:border-emerald-600 focus:bg-white"
              value={filters.propertyCategory}
              onChange={(e) =>
                setFilters({ ...filters, propertyCategory: e.target.value })
              }
            >
              <option value="">{t("home.categoryPlaceholder")}</option>
              <option value="house">{t("home.house")}</option>
              <option value="land">{t("home.land")}</option>
              <option value="apartment">{t("home.apartment")}</option>
            </select>

            <div className="relative">
              <DollarSign className="absolute top-3.5 left-3.5 h-4 w-4 text-emerald-600" />

              <input
                type="number"
                min="0"
                placeholder={t("home.maxPrice")}
                aria-label={t("home.maxPrice")}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pr-3 pl-9 text-sm outline-none transition focus:border-emerald-600 focus:bg-white"
                value={filters.maxPrice}
                onChange={(e) =>
                  setFilters({ ...filters, maxPrice: e.target.value })
                }
              />
            </div>

            <button
              type="submit"
              className="flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-emerald-700 px-5 py-2.5 font-bold text-white shadow-md shadow-emerald-900/20 transition hover:bg-emerald-800"
            >
              <Search className="h-4 w-4" />
              <span>{t("home.search")}</span>
            </button>
          </form>
        </div>
      </section>

      <section className="relative z-10 mx-auto -mt-10 max-w-5xl px-4">
        <div className="grid grid-cols-1 divide-y divide-slate-100 rounded-2xl border border-slate-200/80 bg-white p-6 text-center shadow-lg sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <div className="flex flex-col items-center justify-center pt-2 sm:pt-0">
            <div className="flex items-center gap-2 text-2xl font-extrabold text-emerald-700 sm:text-3xl">
              <ShieldCheck className="h-6 w-6 text-amber-500" />
              <span>{t("home.verified")}</span>
            </div>

            <p className="mt-1 text-xs text-slate-500 sm:text-sm">
              {t("home.verifiedDescription")}
            </p>
          </div>

          <div className="flex flex-col items-center justify-center pt-4 sm:pt-0">
            <div className="text-2xl font-extrabold text-slate-900 sm:text-3xl">
              {properties.length}+ {t("home.properties")}
            </div>

            <p className="mt-1 text-xs text-slate-500 sm:text-sm">
              {t("home.propertiesDescription")}
            </p>
          </div>

          <div className="flex flex-col items-center justify-center pt-4 sm:pt-0">
            <div className="text-2xl font-extrabold text-emerald-700 sm:text-3xl">
              {t("home.directContact")}
            </div>

            <p className="mt-1 text-xs text-slate-500 sm:text-sm">
              {t("home.directContactDescription")}
            </p>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
        <div className="mb-8 flex flex-col justify-between gap-4 md:flex-row md:items-center">
          <div>
            <h2 className="text-2xl font-extrabold text-slate-900 sm:text-3xl">
              {t("home.latestListings")}
            </h2>

            <p className="mt-1 text-sm text-slate-500">
              {t("home.listingsDescription")}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleQuickTab("all")}
              className={`rounded-xl px-4 py-2 text-xs font-bold transition sm:text-sm ${
                activeQuickTab === "all"
                  ? "bg-slate-900 text-white shadow-sm"
                  : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              }`}
            >
              {t("home.all")}
            </button>

            <button
              type="button"
              onClick={() => handleQuickTab("rent")}
              className={`flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition sm:text-sm ${
                activeQuickTab === "rent"
                  ? "bg-emerald-700 text-white shadow-sm"
                  : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              }`}
            >
              <HomeIcon className="h-4 w-4" />
              {t("home.rentTab")}
            </button>

            <button
              type="button"
              onClick={() => handleQuickTab("sale_house")}
              className={`flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition sm:text-sm ${
                activeQuickTab === "sale_house"
                  ? "bg-emerald-700 text-white shadow-sm"
                  : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Building2 className="h-4 w-4" />
              {t("home.saleHouseTab")}
            </button>

            <button
              type="button"
              onClick={() => handleQuickTab("land")}
              className={`rounded-xl px-4 py-2 text-xs font-bold transition sm:text-sm ${
                activeQuickTab === "land"
                  ? "bg-amber-600 text-white shadow-sm"
                  : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              }`}
            >
              {t("home.landTab")}
            </button>

            {activeQuickTab !== "all" && (
              <button
                type="button"
                onClick={resetFilters}
                title={t("home.reset")}
                aria-label={t("home.reset")}
                className="rounded-xl border border-red-200 bg-red-50 p-2 text-red-600 transition hover:bg-red-100"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div
                key={n}
                className="animate-pulse overflow-hidden rounded-2xl border border-slate-200 bg-white"
              >
                <div className="h-52 bg-slate-200" />

                <div className="space-y-3 p-5">
                  <div className="h-5 w-3/4 rounded bg-slate-200" />
                  <div className="h-6 w-1/3 rounded bg-slate-200" />
                  <div className="h-4 w-1/2 rounded bg-slate-200" />
                  <div className="mt-4 h-10 rounded-xl bg-slate-200" />
                </div>
              </div>
            ))}
          </div>
        ) : properties.length === 0 ? (
          <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-12 text-center">
            <p className="mb-1 text-lg font-bold text-slate-700">
              {t("home.noProperties")}
            </p>

            <p className="mb-5 text-sm text-slate-500">
              {t("home.noPropertiesDescription")}
            </p>

            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-800"
            >
              <RotateCcw className="h-4 w-4" />
              {t("home.showAll")}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {properties.map((item) => (
              <PropertyCard key={item._id} property={item} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
