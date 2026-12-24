"use client";

import { promptInstall, useInstallState, type InstallState } from "@/lib/install";

/** Marche à suivre selon l'appareil (iPhone, ou installation depuis le menu du navigateur). */
export function InstallSteps({ state, className = "" }: { state: InstallState; className?: string }) {
  if (state === "ios") return (
    <ol className={`space-y-1.5 text-sm text-gray-700 list-decimal list-inside ${className}`}>
      <li>Ouvre clean-shot.app dans <strong>Safari</strong>.</li>
      <li>Touche le bouton <strong>Partager</strong> (le carré avec une flèche vers le haut).</li>
      <li>Choisis <strong>Sur l&apos;écran d&apos;accueil</strong>, puis <strong>Ajouter</strong>.</li>
    </ol>
  );
  if (state === "manual") return (
    <p className={`text-sm text-gray-700 ${className}`}>
      Dans le menu de ton navigateur, choisis <strong>Installer l&apos;application</strong> ou{" "}
      <strong>Ajouter à l&apos;écran d&apos;accueil</strong>. Sur ordinateur, Chrome et Edge affichent aussi une
      icône d&apos;installation dans la barre d&apos;adresse.
    </p>
  );
  return null;
}

export const INSTALL_BUTTON =
  "inline-flex items-center justify-center gap-1.5 rounded-full bg-sky-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-sky-700";

/** Carte "Installer l'appli" de Mon Compte, adaptée à l'appareil. */
export default function InstallAppCard() {
  const state = useInstallState();
  if (state === "unknown") return null;

  return (
    <section className="rounded-2xl border border-sky-200 bg-sky-50 p-5 shadow-sm">
      <div className="flex items-center gap-3">
        <span className="w-10 h-10 shrink-0 flex items-center justify-center rounded-xl bg-white text-lg">📲</span>
        <div className="min-w-0">
          <h2 className="font-semibold text-gray-900">L&apos;appli Clean Shot</h2>
          <p className="text-sm text-gray-600">
            {state === "installed"
              ? "✅ L'appli est installée sur cet appareil."
              : "Installe Clean Shot sur ton écran d'accueil : elle s'ouvre en plein écran, comme une vraie appli."}
          </p>
        </div>
      </div>

      {state === "prompt" && (
        <button onClick={() => { promptInstall(); }} className={`mt-4 ${INSTALL_BUTTON}`}>
          Installer l&apos;appli
        </button>
      )}
      <InstallSteps state={state} className="mt-4" />
    </section>
  );
}
