"use client";

import { useEffect } from "react";
import { startInstallWatch } from "@/lib/install";

/** Enregistre le service worker (appli installable) et capte la proposition d'installation. */
export default function ServiceWorkerSetup() {
  useEffect(() => {
    startInstallWatch();
    if (!("serviceWorker" in navigator)) return;
    // updateViaCache "none" : le navigateur revérifie sw.js à chaque visite
    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .catch(() => { /* facultatif : le site marche sans */ });
  }, []);
  return null;
}
