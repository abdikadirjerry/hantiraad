import { useState, useEffect } from "react";
import { useParams, Link } from "react-router-dom";
import API from "../api/axios";
import { useAuth } from "../context/AuthContext";
import {
  MapPin,
  Phone,
  User,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";

export default function PropertyDetails() {
  const { id } = useParams();
  const { user } = useAuth();
  const [property, setProperty] = useState(null);
  const [selectedIndex, setSelectedIndex] = useState(0); // Sawirka hadda muuqda
  const [message, setMessage] = useState("");
  const [phone, setPhone] = useState(user?.phone || "");
  const [sent, setSent] = useState(false);

  const defaultImg =
    "https://images.unsplash.com/photo-1564013799919-ab600027ffc6?auto=format&fit=crop&w=1000&q=80";

  useEffect(() => {
    API.get(`/properties/${id}`).then(({ data }) => {
      setProperty(data);
      setSelectedIndex(0);
    });
  }, [id]);

  const handleInquiry = async (e) => {
    e.preventDefault();
    try {
      await API.post("/inquiries", { propertyId: id, message, phone });
      setSent(true);
      setMessage("");
    } catch (error) {
      alert(error.response?.data?.message || "Khalad ayaa dhacay");
    }
  };

  if (!property)
    return <div className="p-10 text-center">Waa la soo raraya...</div>;

  // Hubi in sawirro jiraan, haddii kale isticmaal sawirka caadiga ah
  const images =
    property.images && property.images.length > 0
      ? property.images
      : [defaultImg];

  const nextImage = () => {
    setSelectedIndex((prev) => (prev + 1) % images.length);
  };

  const prevImage = () => {
    setSelectedIndex((prev) => (prev - 1 + images.length) % images.length);
  };

  // U beddel lambarka qaabka caalamiga ah ee WhatsApp (tusaale: 0634000000 -> 252634000000)
  const formatWhatsAppNumber = (rawPhone) => {
    if (!rawPhone) return "";
    let cleaned = rawPhone.replace(/\D/g, ""); // Ka saar wixii aan lambar ahayn (+, meelaha banaan, iwm)
    if (cleaned.startsWith("0")) {
      cleaned = "252" + cleaned.slice(1); // Ku beddel 0-da hore 252
    } else if (!cleaned.startsWith("252")) {
      cleaned = "252" + cleaned;
    }
    return cleaned;
  };

  // Diyaari fariinta tooska ah ee WhatsApp-ka
  const whatsappPhone = formatWhatsAppNumber(property.agent?.phone);
  const whatsappMessage = encodeURIComponent(
    `Asc ${property.agent?.name}, waxaan ka arkay Hantiraad: "${property.title}" (${property.location?.district}) oo qiimihiisu yahay $${property.price.toLocaleString()}. Ma heli karaa faahfaahin dheeraad ah?`,
  );
  const whatsappUrl = `https://wa.me/${whatsappPhone}?text=${whatsappMessage}`;

  return (
    <div className="max-w-6xl mx-auto px-4 py-10 grid grid-cols-1 lg:grid-cols-3 gap-8">
      <div className="lg:col-span-2 bg-white rounded-xl shadow-sm border p-6">
        {/* Sawirka Weyn (Main Image + Next/Prev Arrows) */}
        <div className="relative mb-4 group">
          <img
            src={images[selectedIndex]}
            alt={property.title}
            className="w-full h-96 object-cover rounded-xl transition-all duration-300"
          />

          {/* Fallaadhaha bidix iyo midig haddii ay ka badan yihiin 1 sawir */}
          {images.length > 1 && (
            <>
              <button
                onClick={prevImage}
                className="absolute left-3 top-1/2 -translate-y-1/2 bg-black/50 hover:bg-black/75 text-white p-2 rounded-full transition"
                aria-label="Sawirkii hore"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <button
                onClick={nextImage}
                className="absolute right-3 top-1/2 -translate-y-1/2 bg-black/50 hover:bg-black/75 text-white p-2 rounded-full transition"
                aria-label="Sawirka xiga"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
              <span className="absolute bottom-3 right-3 bg-black/65 text-white text-xs px-3 py-1 rounded-full">
                {selectedIndex + 1} / {images.length}
              </span>
            </>
          )}
        </div>

        {/* Sawirrada Yaryar (Thumbnails) */}
        {images.length > 1 && (
          <div className="flex gap-3 overflow-x-auto pb-2 mb-6">
            {images.map((img, idx) => (
              <button
                key={idx}
                onClick={() => setSelectedIndex(idx)}
                className={`relative flex-shrink-0 w-20 h-16 rounded-lg overflow-hidden border-2 transition ${
                  selectedIndex === idx
                    ? "border-emerald-600 ring-2 ring-emerald-200"
                    : "border-transparent opacity-65 hover:opacity-100"
                }`}
              >
                <img
                  src={img}
                  alt={`Sawir ${idx + 1}`}
                  className="w-full h-full object-cover"
                />
              </button>
            ))}
          </div>
        )}

        {/* Cinwaanka iyo Qiimaha */}
        <div className="flex flex-wrap justify-between items-center gap-2 mb-4">
          <h1 className="text-3xl font-bold text-gray-900">{property.title}</h1>
          <span className="text-2xl font-extrabold text-emerald-700">
            ${property.price.toLocaleString()}
          </span>
        </div>

        <p className="flex items-center text-gray-600 mb-6">
          <MapPin className="w-5 h-5 text-emerald-600 mr-1" />
          {property.location?.district}{" "}
          {property.location?.landmark && `- (${property.location.landmark})`}
        </p>

        {/* Sifooyinka Hantida */}
        <div className="grid grid-cols-3 gap-4 bg-gray-50 p-4 rounded-xl mb-6 text-center">
          <div>
            <p className="text-xs text-gray-500">Nooca</p>
            <p className="font-bold capitalize">{property.propertyCategory}</p>
          </div>
          <div>
            <p className="text-xs text-gray-500">Qolalka / Cabbirka</p>
            <p className="font-bold">
              {property.propertyCategory === "land"
                ? property.specifications?.areaSize
                : `${property.specifications?.bedrooms} Qol`}
            </p>
          </div>
          <div>
            <p className="text-xs text-gray-500">Xaaladda</p>
            <p className="font-bold capitalize">
              {property.listingType === "rent" ? "Kiro" : "Iib"}
            </p>
          </div>
        </div>

        <h3 className="font-bold text-lg mb-2">Faahfaahin Dheeraad ah</h3>
        <p className="text-gray-700 leading-relaxed whitespace-pre-line">
          {property.description}
        </p>
      </div>

      {/* Contact / Inquiry Box */}
      <div className="bg-white rounded-xl shadow-sm border p-6 h-fit">
        <h3 className="font-bold text-xl mb-4 border-b pb-3">La Xiriir Dilaalka / Iibiyaha</h3>
        
        <div className="flex items-center gap-3 mb-4">
          <div className="bg-emerald-100 p-3 rounded-full text-emerald-700"><User className="w-6 h-6" /></div>
          <div>
            <p className="font-bold text-gray-800">{property.agent?.name}</p>
            <p className="text-sm text-gray-500 flex items-center gap-1"><Phone className="w-3.5 h-3.5" /> {property.agent?.phone}</p>
          </div>
        </div>

        {/* Badhanka Tooska ah ee WhatsApp (Click-to-Chat) */}
        {whatsappPhone && (
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full mb-5 bg-[#25D366] hover:bg-[#1ebe5d] text-white font-bold py-2.5 px-4 rounded-lg flex items-center justify-center gap-2 transition shadow-sm"
          >
            <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24">
              <path d="M12.031 6.172c-3.181 0-5.767 2.586-5.768 5.766-.001 1.298.38 2.27 1.019 3.287l-.582 2.128 2.182-.573c.978.58 1.911.928 3.145.929 3.178 0 5.767-2.587 5.768-5.766.001-3.187-2.575-5.77-5.764-5.771zm3.392 8.244c-.144.405-.837.774-1.17.824-.299.045-.677.063-1.092-.069-.252-.08-.575-.187-.988-.365-1.739-.751-2.874-2.502-2.961-2.617-.087-.116-.708-.94-.708-1.793s.448-1.273.607-1.446c.159-.173.346-.217.462-.217l.332.006c.106.005.249-.04.39.298.144.347.491 1.2.534 1.287.043.087.072.188.014.304-.058.116-.087.188-.173.289l-.26.304c-.087.086-.177.18-.076.354.101.174.449.741.964 1.201.662.591 1.221.774 1.394.86s.274.072.376-.043c.101-.116.433-.506.549-.68.116-.173.231-.145.39-.087s1.011.477 1.184.564.289.13.332.202c.045.072.045.419-.1.824z" />
            </svg>
            <span>Kala Hadal WhatsApp</span>
          </a>
        )}

        <div className="relative flex py-2 items-center mb-4">
          <div className="flex-grow border-t border-gray-200"></div>
          <span className="flex-shrink mx-3 text-xs text-gray-400 uppercase">Ama fariin halkan ka dir</span>
          <div className="flex-grow border-t border-gray-200"></div>
        </div>

        {user ? (
          sent ? (
            <div className="bg-emerald-50 text-emerald-800 p-4 rounded-lg flex items-center gap-2">
              <CheckCircle className="w-5 h-5" /> Codsigaaga waa la diray!
              Dilaalku wuu kula soo xiriiri doonaa.
            </div>
          ) : (
            <form onSubmit={handleInquiry} className="space-y-3">
              <input
                type="text"
                required
                placeholder="Lambarkaaga (WhatsApp / Wacitaan)"
                className="w-full border rounded-lg p-2.5 outline-none"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
              <textarea
                rows="4"
                required
                placeholder="Qor fariintaada (tusaale: Waxaan rabaa inaan soo arko gurigan...)"
                className="w-full border rounded-lg p-2.5 outline-none"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
              <button
                type="submit"
                className="w-full bg-emerald-600 text-white font-bold py-2.5 rounded-lg hover:bg-emerald-700"
              >
                Dir Codsiga (Dalbo)
              </button>
            </form>
          )
        ) : (
          <div className="bg-gray-50 p-4 rounded-lg text-center">
            <p className="text-sm text-gray-600 mb-3">
              Si aad u dalbato gurigan ama dhulkan, fadlan soo gal akoonkaaga.
            </p>
            <Link
              to="/login"
              className="inline-block bg-emerald-600 text-white px-4 py-2 rounded-lg font-medium"
            >
              Soo Gal Hadda
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
