"use client";

import { useEffect } from "react";
import { useAuth } from "@/context/AuthContext";
import { startInstallWatch } from "@/lib/install";
import { syncPush } from "@/lib/push";

/**
 * Enregistre le service worker (appli installable, notifications), capte la
 * proposition d'installation, et resynchronise l'abonnement aux notifications
 * de l'appareil avec le compte connecté.
 */
export default function ServiceWorkerSetup() {
  const { user } = useAuth();
  const token = user?.token;

  useEffect(() => {
    if (token) syncPush(token);
  }, [token]);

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
