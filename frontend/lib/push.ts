/**
 * Notifications push côté navigateur : abonnement de l'appareil courant.
 * L'envoi se fait depuis le backend (backend/services/push.py), l'affichage
 * par le service worker (public/sw.js).
 */
import { notifications } from "@/lib/api";
import { isIOS, isStandalone } from "@/lib/install";

/**
 * - supported     : l'appareil peut recevoir des notifications ;
 * - needs-install : iPhone / iPad hors de l'appli installée (Apple les réserve
 *                   aux applis ajoutées à l'écran d'accueil) ;
 * - unsupported   : navigateur trop ancien ou sans notifications.
 */
export type PushSupport = "supported" | "needs-install" | "unsupported";

export function pushSupport(): PushSupport {
  const capable = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (isIOS() && !isStandalone()) return "needs-install";
  return capable ? "supported" : "unsupported";
}

function base64UrlToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

async function registration(): Promise<ServiceWorkerRegistration> {
  // Normalement déjà enregistré par ServiceWorkerSetup ; register() est sans effet s'il l'est
  return (await navigator.serviceWorker.getRegistration("/"))
    ?? navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== "supported") return null;
  return (await registration()).pushManager.getSubscription();
}

async function sendToBackend(sub: PushSubscription, token: string) {
  const json = sub.toJSON();
  await notifications.subscribe(
    { endpoint: sub.endpoint, keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" } },
    token,
  );
}

/** Demande l'autorisation puis abonne l'appareil. À appeler sur un clic (exigé par les navigateurs). */
export async function enablePush(publicKey: string, token: string): Promise<NotificationPermission> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission;
  const reg = await registration();
  const sub = (await reg.pushManager.getSubscription())
    ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToUint8Array(publicKey) });
  await sendToBackend(sub, token);
  return permission;
}

/** Désabonne l'appareil, côté serveur puis navigateur. */
export async function disablePush(token: string): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  await notifications.unsubscribe(sub.endpoint, token).catch(() => { /* le serveur l'oubliera au 1er envoi raté */ });
  await sub.unsubscribe();
}

/**
 * Renvoie l'abonnement existant au serveur, à chaque ouverture : le
 * navigateur peut le renouveler de lui-même, et le serveur doit connaître le
 * compte connecté sur l'appareil. Silencieux en cas d'échec.
 */
export async function syncPush(token: string): Promise<void> {
  try {
    if (pushSupport() !== "supported" || Notification.permission !== "granted") return;
    const sub = await currentSubscription();
    if (sub) await sendToBackend(sub, token);
  } catch { /* facultatif */ }
}
