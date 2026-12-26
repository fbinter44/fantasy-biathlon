"use client";

import { useEffect, useState } from "react";
import { isMobile, promptInstall, useInstallState } from "@/lib/install";
import { INSTALL_BUTTON, InstallSteps } from "@/components/InstallAppCard";

const SEEN_KEY = "installPromptSeen";
const DELAY_MS = 2500; // laisse la page s'afficher avant de proposer l'installation

/**
 * Fenêtre "Installe l'appli", une seule fois par appareil, sur téléphone
 * uniquement et si l'appli n'est pas déjà installée. Fermée (quel que soit le
 * bouton), elle ne revient plus : la carte de Mon Compte reste disponible.
 * Rendue par RaceNotifications, qui ne l'affiche pas en même temps que la
 * fenêtre "Nouveaux résultats".
 */
export default function InstallPrompt() {
  const state = useInstallState();
  const [show, setShow] = useState(false);

  const eligible = state !== "unknown" && state !== "installed";
  useEffect(() => {
    if (!eligible || !isMobile() || localStorage.getItem(SEEN_KEY)) return;
    const id = setTimeout(() => setShow(true), DELAY_MS);
    return () => clearTimeout(id);
  }, [eligible]);

  if (!show || !eligible) return null;

  function close() {
    localStorage.setItem(SEEN_KEY, "1");
    setShow(false);
  }

  return (
    <div className="fixed inset-x-0 bottom-0 z-50 flex justify-center px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pointer-events-none">
      <div
        role="dialog"
        aria-label="Installer l'appli Clean Shot"
        className="pointer-events-auto w-full max-w-md bg-white rounded-2xl shadow-2xl border border-gray-200 p-4 animate-[slideUp_0.3s_ease-out]"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {/* eslint-disable-next-line @next/next/no-img-element -- petite icône statique, pas besoin de next/image */}
            <img src="/icons/icon-192.png" alt="" width={44} height={44} className="shrink-0 rounded-xl border border-gray-100" />
            <div className="min-w-0">
              <p className="font-semibold text-gray-900">Installe l&apos;appli Clean Shot</p>
              <p className="text-sm text-gray-600">Ouvre-la en un clic depuis ton écran d&apos;accueil, sans passer par le navigateur.</p>
            </div>
          </div>
          <button
            onClick={close}
            aria-label="Fermer"
            className="shrink-0 -mt-1 -mr-1 p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100"
          >
            ✕
          </button>
        </div>

        <InstallSteps state={state} className="mt-3 rounded-xl bg-sky-50 px-3 py-2.5" />

        <div className="mt-3 flex items-center justify-end gap-2">
          {state === "prompt" ? (
            <>
              <button onClick={close} className="px-3 py-2 text-sm font-medium text-gray-500 hover:text-gray-700">
                Plus tard
              </button>
              <button onClick={() => { close(); promptInstall(); }} className={INSTALL_BUTTON}>
                Installer
              </button>
            </>
          ) : (
            <button onClick={close} className={INSTALL_BUTTON}>J&apos;ai compris</button>
          )}
        </div>
        <p className="mt-2 text-xs text-gray-400 text-center">Tu retrouveras ces infos dans Mon Compte.</p>
      </div>
    </div>
  );
}
