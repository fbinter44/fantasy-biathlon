/*
 * Service worker de Clean Shot.
 * Étape 1 (appli installable) : volontairement minimal, aucun cache hors
 * ligne, pour ne jamais servir une vieille version du site. Les gestionnaires
 * de notifications (push, notificationclick) viendront à l'étape 2.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
