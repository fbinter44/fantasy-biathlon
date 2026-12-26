"use client";

import { useEffect, useState } from "react";
import { notifications, type NotificationPrefs } from "@/lib/api";
import { currentSubscription, disablePush, enablePush, pushSupport, type PushSupport } from "@/lib/push";

const PREFS: { key: keyof NotificationPrefs; label: string; hint: string }[] = [
  { key: "race_reminder", label: "⏰ Course dans 1 h sans prono", hint: "Un rappel si tu n'as pas encore pronostiqué la course." },
  { key: "race_start", label: "🏁 Départ de la course", hint: "Quand une course que tu as pronostiquée démarre." },
  { key: "results", label: "🏆 Résultats officiels", hint: "Le vainqueur, et si ton prono est bon." },
  { key: "weekend_recap", label: "📊 Récap du week-end", hint: "Le bilan de tes ski clubs après chaque week-end de courses." },
  { key: "season_deadline", label: "📅 Date limite des pronos saison", hint: "Un rappel avant la clôture des pronos de la saison." },
];

/** État des notifications sur CET appareil (les préférences, elles, valent pour tous). */
type DeviceState = "loading" | PushSupport | "denied" | "off" | "on";

function Toggle({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: () => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      disabled={disabled}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${checked ? "bg-indigo-600" : "bg-gray-300"}`}
    >
      <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? "translate-x-5" : "translate-x-0.5"}`} />
    </button>
  );
}

/** Carte "Notifications" de Mon Compte : interrupteur de l'appareil, préférences. */
export default function NotificationsCard({ token }: { token: string }) {
  const [publicKey, setPublicKey] = useState<string | null>(null); // null = pas encore chargé
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const [device, setDevice] = useState<DeviceState>("loading");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let cancelled = false;
    notifications.settings(token)
      .then((s) => { if (!cancelled) { setPublicKey(s.vapid_public_key); setPrefs(s.prefs); } })
      .catch(() => { if (!cancelled) setPublicKey(""); });
    (async () => {
      const support = pushSupport();
      let state: DeviceState = support;
      if (support === "supported") {
        state = Notification.permission === "denied" ? "denied" : (await currentSubscription().catch(() => null)) ? "on" : "off";
      }
      if (!cancelled) setDevice(state);
    })();
    return () => { cancelled = true; };
  }, [token]);

  async function enable() {
    if (!publicKey) return;
    setBusy(true); setMessage("");
    try {
      const permission = await enablePush(publicKey, token);
      setDevice(permission === "granted" ? "on" : permission === "denied" ? "denied" : "off");
    } catch (e: unknown) {
      setMessage(e instanceof Error ? `❌ ${e.message}` : "❌ Activation impossible.");
    } finally { setBusy(false); }
  }

  async function disable() {
    setBusy(true); setMessage("");
    try {
      await disablePush(token);
      setDevice("off");
    } catch {
      setMessage("❌ Désactivation impossible, réessaie.");
    } finally { setBusy(false); }
  }

  async function togglePref(key: keyof NotificationPrefs) {
    if (!prefs) return;
    const previous = prefs;
    const next = { ...prefs, [key]: !prefs[key] };
    setPrefs(next); // enregistré tout de suite ; ancienne valeur remise si l'enregistrement échoue
    try {
      await notifications.updatePrefs(next, token);
    } catch {
      setPrefs(previous);
      setMessage("❌ Préférence non enregistrée, réessaie.");
    }
  }

  const serverReady = !!publicKey;

  return (
    <section className="rounded-2xl border border-indigo-200 bg-indigo-50 p-5 shadow-sm">
      <div className="flex items-center gap-3">
        <span className="w-10 h-10 shrink-0 flex items-center justify-center rounded-xl bg-white text-lg">🔔</span>
        <div className="min-w-0">
          <h2 className="font-semibold text-gray-900">Notifications</h2>
          <p className="text-sm text-gray-600">Les rappels et résultats de course, directement sur ton téléphone.</p>
        </div>
      </div>

      {/* ── Cet appareil ── */}
      <div className="mt-4 rounded-xl bg-white px-4 py-3">
        <p className="text-xs font-medium uppercase tracking-wide text-gray-400 mb-1.5">Sur cet appareil</p>
        {publicKey === null || device === "loading" ? (
          <div className="h-9 rounded-lg bg-gray-100 animate-pulse" />
        ) : !serverReady ? (
          <p className="text-sm text-gray-500">Les notifications ne sont pas encore disponibles.</p>
        ) : device === "needs-install" ? (
          <p className="text-sm text-gray-700">
            Sur iPhone, les notifications ne marchent que dans l&apos;appli installée : installe-la (carte au-dessus),
            puis ouvre-la depuis ton écran d&apos;accueil pour les activer.
          </p>
        ) : device === "unsupported" ? (
          <p className="text-sm text-gray-500">Ce navigateur ne gère pas les notifications.</p>
        ) : device === "denied" ? (
          <p className="text-sm text-gray-700">
            Les notifications sont bloquées pour Clean Shot. Autorise-les dans les réglages de ton navigateur ou de ton
            téléphone, puis recharge la page.
          </p>
        ) : (
          <div className="flex items-center gap-3">
            {/* Le texte dit ce que fait l'interrupteur, et le déclenche aussi */}
            <button
              type="button"
              onClick={device === "on" ? disable : enable}
              disabled={busy}
              className="min-w-0 flex-1 text-left text-sm font-medium text-gray-700 disabled:opacity-60"
            >
              {device === "on" ? "Désactiver" : "Activer"}
            </button>
            <Toggle
              checked={device === "on"}
              onChange={device === "on" ? disable : enable}
              disabled={busy}
              label="Notifications sur cet appareil"
            />
          </div>
        )}
        {message && <p className="mt-2 text-sm text-gray-700">{message}</p>}
      </div>

      {/* ── Préférences (tous les appareils) ── */}
      {serverReady && prefs && (
        <div className="mt-4">
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500 mb-1">Ce que tu veux recevoir</p>
          <p className="text-xs text-gray-500 mb-2">
            Valable sur tous tes appareils.
          </p>
          <ul className="divide-y divide-indigo-100 rounded-xl bg-white px-4">
            {PREFS.map(({ key, label, hint }) => (
              <li key={key} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-gray-900">{label}</p>
                  <p className="text-xs text-gray-500">{hint}</p>
                </div>
                <Toggle checked={prefs[key]} onChange={() => togglePref(key)} label={label} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
