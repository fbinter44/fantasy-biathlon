/*
 * Service worker de Clean Shot.
 * - Aucun cache hors ligne, volontairement : jamais de vieille version du site.
 * - Notifications push : affichage (push) et ouverture de la bonne page au clic.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  // Uniquement une page du site : un message ne doit pas pouvoir ouvrir un autre site
  const url = typeof data.url === "string" && data.url.startsWith("/") && !data.url.startsWith("//") ? data.url : "/";
  event.waitUntil(
    self.registration.showNotification(data.title || "Clean Shot", {
      body: data.body || "",
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png", // Android : petite icône de la barre d'état
      tag: data.tag || undefined,   // même tag = remplace la notification précédente
      lang: "fr",
      data: { url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil((async () => {
    // Appli déjà ouverte : on la ramène au premier plan sur la bonne page
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin !== self.location.origin) continue;
      await client.focus();
      if ("navigate" in client) await client.navigate(target).catch(() => {});
      return;
    }
    await self.clients.openWindow(target);
  })());
});
