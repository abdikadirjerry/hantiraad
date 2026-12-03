import { Link } from "react-router-dom";
import { Home, Phone, Mail, MapPin } from "lucide-react";

export default function Footer() {
  return (
    <footer className="bg-slate-900 text-slate-300 border-t border-slate-800 mt-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 grid grid-cols-1 md:grid-cols-3 gap-8">
        <div>
          <Link
            to="/"
            className="flex items-center gap-2 text-2xl font-extrabold text-white mb-3"
          >
            <div className="bg-emerald-600 p-1.5 rounded-lg">
              <Home className="w-5 h-5 text-white" />
            </div>
            <span>
              Hanti<span className="text-emerald-400">raad</span>
            </span>
          </Link>
          <p className="text-sm text-slate-400 leading-relaxed">
            Madal casri ah oo isku xirta dadka raadinaya guryo kiro ah, guryo
            iib ah, iyo dhulal la hubiyay iyo dilaaliinta lagu kalsoon yahay.
          </p>
        </div>

        <div>
          <h4 className="text-white font-bold mb-3">Bogagga Muhiimka ah</h4>
          <ul className="space-y-2 text-sm">
            <li>
              <Link to="/" className="hover:text-emerald-400 transition">
                Guryaha & Dhulalka
              </Link>
            </li>
            <li>
              <Link to="/login" className="hover:text-emerald-400 transition">
                Soo Gal Akoonkaaga
              </Link>
            </li>
            <li>
              <Link
                to="/register"
                className="hover:text-emerald-400 transition"
              >
                Is-diiwaangeli (Macmiil / Dilaal)
              </Link>
            </li>
          </ul>
        </div>

        <div>
          <h4 className="text-white font-bold mb-3">Nala Soo Xiriir</h4>
          <ul className="space-y-2 text-sm text-slate-400">
            <li className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-emerald-500" /> Hargeisa,
              Somaliland
            </li>
            <li className="flex items-center gap-2">
              <Phone className="w-4 h-4 text-emerald-500" /> +252 63 4000000
            </li>
            <li className="flex items-center gap-2">
              <Mail className="w-4 h-4 text-emerald-500" /> info@hantiraad.com
            </li>
          </ul>
        </div>
      </div>

      <div className="border-t border-slate-800 py-4 text-center text-xs text-slate-500">
        © {new Date().getFullYear()} Hantiraad Real Estate System. Xuquuqda oo
        dhan way dhowran tahay.
      </div>
    </footer>
  );
}
