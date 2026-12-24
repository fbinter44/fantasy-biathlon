"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useSeason } from "@/context/SeasonContext";
import { auth, classement, leagues, UserPublic } from "@/lib/api";
import InstallAppCard from "@/components/InstallAppCard";
import NotificationsCard from "@/components/NotificationsCard";

// Valeur envoyée dans l'e-mail de feedback → libellé + style de la pastille
const FEEDBACK_TYPES = [
  // Pastille choisie = aplat de couleur moyenne (ni vif, ni pâle)
  { value: "Suggestion",   label: "💡 Suggestion",   on: "bg-amber-200 border-amber-300 text-amber-900",   off: "bg-white border-gray-200 text-gray-600 hover:bg-amber-50" },
  { value: "Bug",          label: "🐛 Bug",          on: "bg-red-200 border-red-300 text-red-900",         off: "bg-white border-gray-200 text-gray-600 hover:bg-red-50" },
  { value: "Amélioration", label: "✨ Amélioration", on: "bg-violet-200 border-violet-300 text-violet-900", off: "bg-white border-gray-200 text-gray-600 hover:bg-violet-50" },
  { value: "Autre",        label: "💬 Autre",        on: "bg-gray-300 border-gray-400 text-gray-900",       off: "bg-white border-gray-200 text-gray-600 hover:bg-gray-50" },
];

const INPUT = "w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500";

function Feedback({ msg }: { msg: string }) {
  if (!msg) return null;
  return <p className={`text-sm ${msg.startsWith("✅") ? "text-green-600" : "text-red-600"}`}>{msg}</p>;
}

/** Champ mot de passe avec bouton œil pour afficher / masquer la saisie. */
function PasswordInput({
  value, onChange, placeholder, autoComplete,
}: { value: string; onChange: (v: string) => void; placeholder: string; autoComplete: string }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input
        type={visible ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        required
        className={`${INPUT} pr-10`}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? "Masquer le mot de passe" : "Afficher le mot de passe"}
        className="absolute inset-y-0 right-0 px-3 text-gray-400 hover:text-gray-600"
      >
        {visible ? (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden>
            <path strokeLinecap="round" strokeLinejoin="round" d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.1A9.8 9.8 0 0 1 12 5c5 0 9 4.5 10 7-.4 1-1.2 2.3-2.4 3.5M6.6 6.6C4.4 8 2.9 10 2 12c1 2.5 5 7 10 7 1.8 0 3.4-.6 4.8-1.4" />
          </svg>
        ) : (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden>
            <path strokeLinecap="round" strokeLinejoin="round" d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        )}
      </button>
    </div>
  );
}

interface Stats {
  clubs: number;
  points: number | null; // null = pas classé (pas de pronos saison)
  rank: number | null;
  players: number;
}

export default function ComptePage() {
  const { user, loading: authLoading, signIn } = useAuth();
  const { defaultSeason } = useSeason();
  const router = useRouter();

  const [profile, setProfile] = useState<UserPublic | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);

  // Pseudo (modifié directement dans la carte profil)
  const [editingName, setEditingName] = useState(false);
  const [newUsername, setNewUsername] = useState("");
  const [usernameMsg, setUsernameMsg] = useState("");

  // Mot de passe (formulaire replié par défaut)
  const [pwdOpen, setPwdOpen] = useState(false);
  const [oldPwd, setOldPwd] = useState("");
  const [newPwd, setNewPwd] = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");
  const [pwdMsg, setPwdMsg] = useState("");

  // Feedback
  const [fbType, setFbType] = useState("Suggestion");
  const [fbSubject, setFbSubject] = useState("");
  const [fbMessage, setFbMessage] = useState("");
  const [fbMsg, setFbMsg] = useState("");

  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.push("/login"); return; }
    auth.me(user.token).then((p) => {
      setProfile(p);
      setNewUsername(p.username);
    }).finally(() => setLoading(false));

    // Chiffres de la carte profil : facultatifs, silencieux en cas d'erreur
    Promise.all([leagues.mine(user.token), classement.global(defaultSeason.code)])
      .then(([myLeagues, ranking]) => {
        const me = ranking.find((p) => p.user_id === user.user_id);
        setStats({
          clubs: myLeagues.length,
          points: me?.total_points ?? null,
          rank: me?.rank ?? null,
          players: ranking.length,
        });
      })
      .catch(() => {});
  }, [user, authLoading, router, defaultSeason.code]);

  async function handleUsername(e: React.SyntheticEvent) {
    e.preventDefault();
    if (!user) return;
    setUsernameMsg("");
    try {
      const updated = await auth.updateUsername(newUsername, user.token);
      setProfile(updated);
      signIn({ ...user, username: updated.username });
      setEditingName(false);
      setUsernameMsg("✅ Pseudo mis à jour !");
    } catch (err: unknown) {
      setUsernameMsg(err instanceof Error ? err.message : "Erreur");
    }
  }

  function cancelUsername() {
    setEditingName(false);
    setNewUsername(profile?.username ?? "");
    setUsernameMsg("");
  }

  async function handlePassword(e: React.SyntheticEvent) {
    e.preventDefault();
    if (!user) return;
    setPwdMsg("");
    if (newPwd !== confirmPwd) { setPwdMsg("Les mots de passe ne correspondent pas."); return; }
    if (newPwd.length < 6) { setPwdMsg("Au moins 6 caractères."); return; }
    try {
      const res = await auth.updatePassword(oldPwd, newPwd, user.token);
      setPwdMsg(`✅ ${res.detail}`);
      setOldPwd(""); setNewPwd(""); setConfirmPwd("");
      setPwdOpen(false);
    } catch (err: unknown) {
      setPwdMsg(err instanceof Error ? err.message : "Erreur");
    }
  }

  async function handleFeedback(e: React.SyntheticEvent) {
    e.preventDefault();
    if (!user) return;
    setFbMsg("");
    try {
      await auth.feedback(fbType, fbSubject, fbMessage, user.token);
      setFbMsg("✅ Merci pour ton feedback !");
      setFbSubject(""); setFbMessage("");
    } catch (err: unknown) {
      setFbMsg(err instanceof Error ? err.message : "Erreur");
    }
  }

  if (loading) return (
    <div className="flex justify-center items-center min-h-[60vh] text-gray-400">Chargement...</div>
  );

  const initial = (profile?.username ?? "?").charAt(0).toUpperCase();

  return (
    <main className="max-w-4xl mx-auto px-4 py-8 space-y-6">
      <h1 className="text-2xl font-bold text-gray-900">👤 Mon Compte</h1>

      {/* ── Carte profil ─────────────────────────────────────── */}
      <section className="relative overflow-hidden rounded-2xl border border-blue-200 bg-blue-100 p-6 shadow-sm">
        <div className="flex items-center gap-4">
          <span className="w-16 h-16 shrink-0 flex items-center justify-center rounded-full bg-blue-600 ring-4 ring-white text-white text-3xl font-bold shadow-sm">
            {initial}
          </span>
          <div className="min-w-0 flex-1">
            {editingName ? (
              <form onSubmit={handleUsername} className="flex items-center gap-2">
                <input
                  type="text"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  maxLength={30}
                  required
                  autoFocus
                  aria-label="Nouveau pseudo"
                  className="min-w-0 flex-1 px-3 py-1.5 rounded-lg border border-gray-300 bg-white text-gray-900 text-lg font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button type="submit" aria-label="Enregistrer le pseudo" className="shrink-0 w-9 h-9 rounded-lg bg-blue-600 text-white font-bold hover:bg-blue-700">
                  ✓
                </button>
                <button type="button" onClick={cancelUsername} aria-label="Annuler" className="shrink-0 w-9 h-9 rounded-lg border border-gray-300 bg-white text-gray-600 hover:bg-gray-50">
                  ✕
                </button>
              </form>
            ) : (
              <div className="flex items-center gap-2 min-w-0">
                <p className="text-2xl font-bold text-gray-900 truncate">{profile?.username}</p>
                <button
                  onClick={() => { setEditingName(true); setUsernameMsg(""); }}
                  aria-label="Modifier mon pseudo"
                  title="Modifier mon pseudo"
                  className="shrink-0 w-8 h-8 flex items-center justify-center rounded-lg border border-gray-200 bg-white hover:bg-gray-50 transition-colors"
                >
                  ✏️
                </button>
              </div>
            )}
            <p className="text-sm text-blue-900/70 truncate mt-0.5">{profile?.email}</p>
          </div>
        </div>

        {usernameMsg && (
          <div className="mt-3"><Feedback msg={usernameMsg} /></div>
        )}

        {stats && (
          <div className="mt-5 flex flex-wrap gap-2">
            <span className="px-3 py-1 rounded-full bg-white/80 text-sm font-medium text-blue-900">
              🏔️ {stats.clubs} ski club{stats.clubs > 1 ? "s" : ""}
            </span>
            <span className="px-3 py-1 rounded-full bg-white/80 text-sm font-medium text-blue-900">
              {stats.rank !== null
                ? <>🏆 {stats.points} pts · {stats.rank === 1 ? "1er" : `${stats.rank}e`} / {stats.players} au général</>
                : <>🏆 Pas encore classé cette saison</>}
            </span>
          </div>
        )}
      </section>

      <InstallAppCard />
      {user && <NotificationsCard token={user.token} />}

      <div className="grid gap-6 md:grid-cols-2 md:items-start">
        {/* ── Sécurité ───────────────────────────────────────── */}
        <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-3 mb-4">
            <span className="w-10 h-10 shrink-0 flex items-center justify-center rounded-xl bg-slate-100 text-lg">🔐</span>
            <h2 className="font-semibold text-gray-900">Sécurité</h2>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl bg-gray-50 px-4 py-3">
            <div>
              <p className="text-xs text-gray-500">Mot de passe</p>
              <p className="text-gray-700 tracking-widest">••••••••</p>
            </div>
            <button
              onClick={() => { setPwdOpen((o) => !o); setPwdMsg(""); }}
              aria-expanded={pwdOpen}
              className="shrink-0 px-3 py-1.5 rounded-lg border border-gray-300 bg-white text-sm font-medium text-gray-700 hover:bg-gray-100"
            >
              {pwdOpen ? "Annuler" : "Modifier"}
            </button>
          </div>

          {pwdOpen && (
            <form onSubmit={handlePassword} className="mt-4 space-y-3">
              <PasswordInput value={oldPwd} onChange={setOldPwd} placeholder="Mot de passe actuel" autoComplete="current-password" />
              <PasswordInput value={newPwd} onChange={setNewPwd} placeholder="Nouveau mot de passe (6 caractères min.)" autoComplete="new-password" />
              <PasswordInput value={confirmPwd} onChange={setConfirmPwd} placeholder="Confirmer le nouveau mot de passe" autoComplete="new-password" />
              <button type="submit" className="w-full px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-semibold hover:bg-blue-700 transition-colors">
                Mettre à jour le mot de passe
              </button>
            </form>
          )}
          <div className="mt-3"><Feedback msg={pwdMsg} /></div>
        </section>

        {/* ── Feedback ───────────────────────────────────────── */}
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 shadow-sm">
          <div className="flex items-center gap-3 mb-1">
            <span className="w-10 h-10 shrink-0 flex items-center justify-center rounded-xl bg-amber-100 text-lg">💬</span>
            <h2 className="font-semibold text-gray-900">Feedback & suggestions</h2>
          </div>
          <p className="text-sm text-gray-500 mb-4">Ton avis compte ! Partage tes idées ou signale un bug.</p>

          <form onSubmit={handleFeedback} className="space-y-3">
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Type de feedback">
              {FEEDBACK_TYPES.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  role="radio"
                  aria-checked={fbType === t.value}
                  onClick={() => setFbType(t.value)}
                  className={`px-3 py-1.5 rounded-full border text-sm font-medium transition-colors ${fbType === t.value ? t.on : t.off}`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={fbSubject}
              onChange={(e) => setFbSubject(e.target.value)}
              placeholder="Sujet"
              required
              className={INPUT}
            />
            <textarea
              value={fbMessage}
              onChange={(e) => setFbMessage(e.target.value)}
              placeholder="Ton message…"
              required
              rows={4}
              className={`${INPUT} resize-none`}
            />
            <button type="submit" className="w-full px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-semibold hover:bg-blue-700 transition-colors">
              Envoyer
            </button>
            <Feedback msg={fbMsg} />
          </form>
        </section>
      </div>
    </main>
  );
}
