/** @type {import('next').NextConfig} */
const nextConfig = {
  async headers() {
    return [
      {
        // Le service worker ne doit jamais rester en cache : sinon une
        // nouvelle version mettrait des jours à arriver chez les joueurs
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          // Le service worker ne peut charger que des scripts du site lui-même
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
        ],
      },
    ]
  },
}

module.exports = nextConfig
