/**
 * État d'installation de l'appli (PWA), partagé entre les composants.
 *
 * L'évènement `beforeinstallprompt` (Chrome, Edge, Android) part tôt, souvent
 * avant que le joueur n'ouvre Mon Compte : on le capte dès le chargement
 * (startInstallWatch, appelé par ServiceWorkerSetup) et on le garde ici.
 */
import { useSyncExternalStore } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/**
 * - installed : ouverte depuis l'écran d'accueil, ou installée à l'instant ;
 * - prompt    : le navigateur propose l'installation en un clic ;
 * - ios       : iPhone / iPad, installation manuelle depuis Safari ;
 * - manual    : autres navigateurs, installation depuis leur menu ;
 * - unknown   : rendu serveur, avant de connaître l'appareil.
 */
export type InstallState = "installed" | "prompt" | "ios" | "manual" | "unknown";

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let justInstalled = false;
let watching = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function isIOS(): boolean {
  const ua = navigator.userAgent;
  // iPadOS se présente comme un Mac : on le reconnaît à l'écran tactile
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

/** Téléphone ou tablette (écran tactile comme pointeur principal). */
export function isMobile(): boolean {
  return isIOS() || window.matchMedia("(pointer: coarse)").matches;
}

export function startInstallWatch(): void {
  if (watching) return;
  watching = true;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // pas de bandeau du navigateur : on propose le bouton dans Mon Compte
    deferredPrompt = e as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    justInstalled = true;
    notify();
  });
}

function snapshot(): InstallState {
  if (justInstalled || isStandalone()) return "installed";
  if (deferredPrompt) return "prompt";
  return isIOS() ? "ios" : "manual";
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useInstallState(): InstallState {
  return useSyncExternalStore(subscribe, snapshot, () => "unknown");
}

/** Ouvre la fenêtre d'installation du navigateur (état "prompt" uniquement). */
export async function promptInstall(): Promise<void> {
  const e = deferredPrompt;
  if (!e) return;
  await e.prompt();
  const { outcome } = await e.userChoice;
  // Un évènement ne sert qu'une fois ; refusé, le navigateur en renverra un plus tard
  deferredPrompt = null;
  if (outcome === "accepted") justInstalled = true;
  notify();
}
