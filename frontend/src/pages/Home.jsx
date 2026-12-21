import { useState, useEffect } from "react";
import API from "../api/axios";
import PropertyCard from "../components/PropertyCard";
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
      if (customFilters.district)
        params.append("district", customFilters.district);
      if (customFilters.listingType)
        params.append("listingType", customFilters.listingType);
      if (customFilters.propertyCategory)
        params.append("propertyCategory", customFilters.propertyCategory);
      if (customFilters.maxPrice)
        params.append("maxPrice", customFilters.maxPrice);

      const { data } = await API.get(`/properties?${params.toString()}`);
      setProperties(data);
    } catch (error) {
      console.error("Khalad ayaa dhacay:", error);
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
        console.error("Khalad ayaa dhacay:", error);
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

  // Quick Category Filter Handler (Hal gujis ku kala saar)
  const handleQuickTab = (tab) => {
    setActiveQuickTab(tab);
    let updated = {
      district: "",
      listingType: "",
      propertyCategory: "",
      maxPrice: "",
    };

    if (tab === "rent") updated.listingType = "rent";
    else if (tab === "sale_house") {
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
      {/* 1. HERO SECTION */}
      <section className="relative bg-slate-900 text-white overflow-hidden">
        {/* Background Image Overlay */}
        <div
          className="absolute inset-0 bg-cover bg-center opacity-25"
          style={{
            backgroundImage:
              "url('https://images.unsplash.com/photo-1600596542815-ffad4c1539a9?auto=format&fit=crop&w=1600&q=80')",
          }}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-slate-900/80 via-slate-900/85 to-slate-900" />

        <div className="relative max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-16 pb-24 text-center">
          <div className="inline-flex items-center gap-2 bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 px-4 py-1.5 rounded-full text-xs sm:text-sm font-semibold mb-6">
            <Sparkles className="w-4 h-4 text-amber-400" />
            <span>Madasha 1-aad ee Guryaha & Dhulalka La Hubiyay</span>
          </div>

          <h1 className="text-3xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight leading-tight mb-5">
            Ka Hel <span className="text-emerald-400">Hantiraad</span> Hoygaaga{" "}
            <br className="hidden sm:inline" />
            ama Dhulkaaga Mustaqbalka
          </h1>

          <p className="text-slate-300 text-base sm:text-lg max-w-2xl mx-auto mb-10">
            Si fudud u baar guryo kiro ah, guryo iib ah, iyo dhulal cabbiran oo
            ku yaalla xaafadaha ugu fiican, adigoo toos ula xiriiraya dilaaliin
            la xaqiijiyay.
          </p>

          {/* SEARCH FILTER CARD */}
          <form
            onSubmit={handleSearch}
            className="bg-white p-3 sm:p-4 rounded-2xl shadow-2xl max-w-5xl mx-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-slate-800 border border-slate-200"
          >
            {/* Xaafadda */}
            <div className="relative">
              <MapPin className="w-4 h-4 text-emerald-600 absolute left-3.5 top-3.5" />
              <input
                type="text"
                placeholder="Xaafadda (tusaale: Jigjiga Yar)"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-3 py-2.5 text-sm outline-none focus:border-emerald-600 focus:bg-white transition"
                value={filters.district}
                onChange={(e) =>
                  setFilters({ ...filters, district: e.target.value })
                }
              />
            </div>

            {/* Kiro vs Iib */}
            <select
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:border-emerald-600 focus:bg-white transition"
              value={filters.listingType}
              onChange={(e) =>
                setFilters({ ...filters, listingType: e.target.value })
              }
            >
              <option value="">Kiro & Iib (Dhammaan)</option>
              <option value="rent">Guri Kiro ah</option>
              <option value="sale">Iib (Guri / Dhul)</option>
            </select>

            {/* Nooca Hantida */}
            <select
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:border-emerald-600 focus:bg-white transition"
              value={filters.propertyCategory}
              onChange={(e) =>
                setFilters({ ...filters, propertyCategory: e.target.value })
              }
            >
              <option value="">Nooca Hantida</option>
              <option value="house">Guri (House)</option>
              <option value="land">Dhul (Land)</option>
              <option value="apartment">Apartment</option>
            </select>

            {/* Qiimaha ugu badan */}
            <div className="relative">
              <DollarSign className="w-4 h-4 text-emerald-600 absolute left-3.5 top-3.5" />
              <input
                type="number"
                placeholder="Qiimaha ugu badan"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-3 py-2.5 text-sm outline-none focus:border-emerald-600 focus:bg-white transition"
                value={filters.maxPrice}
                onChange={(e) =>
                  setFilters({ ...filters, maxPrice: e.target.value })
                }
              />
            </div>

            {/* Search Button */}
            <button
              type="submit"
              className="bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl px-5 py-2.5 flex items-center justify-center gap-2 shadow-md shadow-emerald-900/20 transition cursor-pointer"
            >
              <Search className="w-4 h-4" />
              <span>Raadi Hadda</span>
            </button>
          </form>
        </div>
      </section>

      {/* 2. STATS BANNER (Ka dul boodaya Hero-ga) */}
      <section className="max-w-5xl mx-auto px-4 -mt-10 relative z-10">
        <div className="bg-white rounded-2xl shadow-lg border border-slate-200/80 p-6 grid grid-cols-1 sm:grid-cols-3 gap-6 text-center divide-y sm:divide-y-0 sm:divide-x divide-slate-100">
          <div className="flex flex-col items-center justify-center pt-2 sm:pt-0">
            <div className="flex items-center gap-2 text-emerald-700 font-extrabold text-2xl sm:text-3xl">
              <ShieldCheck className="w-6 h-6 text-amber-500" />
              <span>100% La Hubiyay</span>
            </div>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              Maamulka ayaa xaqiijiya hanti kasta
            </p>
          </div>

          <div className="flex flex-col items-center justify-center pt-4 sm:pt-0">
            <div className="text-slate-900 font-extrabold text-2xl sm:text-3xl">
              {properties.length}+ Hanti
            </div>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              Guryo kiro ah, iib ah iyo dhulal diyaar ah
            </p>
          </div>

          <div className="flex flex-col items-center justify-center pt-4 sm:pt-0">
            <div className="text-emerald-700 font-extrabold text-2xl sm:text-3xl">
              Xiriir Toos ah
            </div>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              WhatsApp & Dalab toos ah oo dilaalka ah
            </p>
          </div>
        </div>
      </section>

      {/* 3. QUICK CATEGORY TABS & LISTINGS */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8">
          <div>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900">
              Guryaha & Dhulalka Ugu Dambeeyay
            </h2>
            <p className="text-sm text-slate-500 mt-1">
              Dooro qaybta aad rabto si aad dhakhso ugu hesho xogta ku habboon.
            </p>
          </div>

          {/* Quick Filter Pills */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => handleQuickTab("all")}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition ${
                activeQuickTab === "all"
                  ? "bg-slate-900 text-white shadow-sm"
                  : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-100"
              }`}
            >
              Dhammaan
            </button>

            <button
              onClick={() => handleQuickTab("rent")}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition ${
                activeQuickTab === "rent"
                  ? "bg-emerald-700 text-white shadow-sm"
                  : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-100"
              }`}
            >
              <HomeIcon className="w-4 h-4" /> Guryo Kiro ah
            </button>

            <button
              onClick={() => handleQuickTab("sale_house")}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition ${
                activeQuickTab === "sale_house"
                  ? "bg-emerald-700 text-white shadow-sm"
                  : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-100"
              }`}
            >
              <Building2 className="w-4 h-4" /> Guryo Iib ah
            </button>

            <button
              onClick={() => handleQuickTab("land")}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition ${
                activeQuickTab === "land"
                  ? "bg-amber-600 text-white shadow-sm"
                  : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-100"
              }`}
            >
              Dhulal Iib ah
            </button>

            {activeQuickTab !== "all" && (
              <button
                onClick={resetFilters}
                title="Dib u celi"
                className="p-2 bg-red-50 text-red-600 hover:bg-red-100 rounded-xl border border-red-200 transition"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* LISTINGS GRID */}
        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div
                key={n}
                className="bg-white rounded-2xl border border-slate-200 overflow-hidden animate-pulse"
              >
                <div className="h-52 bg-slate-200" />
                <div className="p-5 space-y-3">
                  <div className="h-5 bg-slate-200 rounded w-3/4" />
                  <div className="h-6 bg-slate-200 rounded w-1/3" />
                  <div className="h-4 bg-slate-200 rounded w-1/2" />
                  <div className="h-10 bg-slate-200 rounded-xl mt-4" />
                </div>
              </div>
            ))}
          </div>
        ) : properties.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center max-w-lg mx-auto">
            <p className="text-slate-700 font-bold text-lg mb-1">
              Wax hanti ah lama helin
            </p>
            <p className="text-slate-500 text-sm mb-5">
              Ma jiraan guryo ama dhulal u dhigma raadintaada hadda. Isku day
              inaad beddesho xaafadda ama qiimaha.
            </p>
            <button
              onClick={resetFilters}
              className="inline-flex items-center gap-2 bg-emerald-700 text-white px-5 py-2.5 rounded-xl font-bold text-sm hover:bg-emerald-800 transition"
            >
              <RotateCcw className="w-4 h-4" /> Soo Saari Dhammaan Hantida
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {properties.map((item) => (
              <PropertyCard key={item._id} property={item} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
