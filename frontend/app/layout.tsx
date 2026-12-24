import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/context/AuthContext";
import { SeasonProvider } from "@/context/SeasonContext";
import Header from "@/components/Header";
import AppGuard from "@/components/AppGuard";
import RaceNotifications from "@/components/RaceNotifications";
import ServiceWorkerSetup from "@/components/ServiceWorkerSetup";
import Link from "next/link";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Clean Shot",
  description: "Fantasy Biathlon : pronostics de biathlon entre amis.",
  // Appli ajoutée à l'écran d'accueil sur iPhone (le manifeste ne suffit pas à iOS)
  appleWebApp: { capable: true, title: "Clean Shot", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  themeColor: "#ffffff",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="fr" className={`${inter.variable} h-full antialiased`}>
      {/* suppressHydrationWarning : des extensions (Grammarly…) ajoutent des attributs au <body> avant React */}
      <body className="min-h-full flex flex-col bg-gray-50" suppressHydrationWarning>
        <AuthProvider>
          <SeasonProvider>
            <Header />
            {/* w-full nécessaire : body est flex-col, et sans largeur explicite
                un enfant flex direct (ici la page courante) peut se calculer
                plus large que le viewport dès qu'il contient un descendant
                large (ex. un tableau) — même avec overflow-x-auto dessus,
                qui ne suffit pas seul à contenir le débordement dans ce cas. */}
            <div className="w-full">
              <AppGuard>
                {children}
              </AppGuard>
            </div>
            <footer className="mt-auto border-t border-gray-100 bg-white">
              <div className="max-w-7xl mx-auto px-4 h-10 flex items-center justify-center gap-4 text-xs text-gray-400">
                <span>© 2026 Clean Shot</span>
                <span className="text-gray-300">·</span>
                <Link href="/confidentialite" className="hover:text-gray-600 transition-colors">
                  Politique de confidentialité
                </Link>
              </div>
            </footer>
            {/* Après le footer : l'espace réservé par le bandeau "En direct"
                se place tout en bas, il ne cache donc ni la page ni le footer */}
            <RaceNotifications />
            <ServiceWorkerSetup />
          </SeasonProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
