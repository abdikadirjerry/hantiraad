import { Link } from "react-router-dom";
import { Home, Phone, Mail, MapPin } from "lucide-react";
import { useLanguage } from "../context/useLanguage";

export default function Footer() {
  const { language } = useLanguage();

  const content = {
    so: {
      description:
        "Madal casri ah oo isku xirta dadka raadinaya guryo kiro ah, guryo iib ah, iyo dhulal la hubiyay iyo dilaaliinta lagu kalsoon yahay.",
      importantLinks: "Bogagga Muhiimka ah",
      properties: "Guryaha & Dhulalka",
      login: "Soo Gal Akoonkaaga",
      register: "Is-diiwaangeli (Macmiil / Dilaal)",
      contact: "Nala Soo Xiriir",
      copyright: "Xuquuqda oo dhan way dhowran tahay.",
    },
    en: {
      description:
        "A modern platform connecting people looking for rental homes, properties for sale, and verified land with trusted real estate agents.",
      importantLinks: "Important Links",
      properties: "Properties & Land",
      login: "Login to Your Account",
      register: "Register (Customer / Agent)",
      contact: "Contact Us",
      copyright: "All rights reserved.",
    },
  };

  const t = content[language] || content.so;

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
            {t.description}
          </p>
        </div>

        <div>
          <h4 className="text-white font-bold mb-3">{t.importantLinks}</h4>

          <ul className="space-y-2 text-sm">
            <li>
              <Link to="/" className="hover:text-emerald-400 transition">
                {t.properties}
              </Link>
            </li>

            <li>
              <Link to="/login" className="hover:text-emerald-400 transition">
                {t.login}
              </Link>
            </li>

            <li>
              <Link
                to="/register"
                className="hover:text-emerald-400 transition"
              >
                {t.register}
              </Link>
            </li>
          </ul>
        </div>

        <div>
          <h4 className="text-white font-bold mb-3">{t.contact}</h4>

          <ul className="space-y-2 text-sm text-slate-400">
            <li className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-emerald-500 shrink-0" />
              Hargeisa, Somaliland
            </li>

            <li className="flex items-center gap-2">
              <Phone className="w-4 h-4 text-emerald-500 shrink-0" />
              +252 63 4000000
            </li>

            <li className="flex items-center gap-2">
              <Mail className="w-4 h-4 text-emerald-500 shrink-0" />
              info@hantiraad.com
            </li>
          </ul>
        </div>
      </div>

      <div className="border-t border-slate-800 py-4 text-center text-xs text-slate-500">
        © {new Date().getFullYear()} Hantiraad Real Estate System. {t.copyright}
      </div>
    </footer>
  );
}
