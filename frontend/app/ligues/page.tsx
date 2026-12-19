"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { leagues, LeagueResponse } from "@/lib/api";

/** Une nouvelle tentative après 1 s en cas d'échec (pic de charge passager). */
async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch {
    await new Promise((r) => setTimeout(r, 1000));
    return fn();
  }
}

function LeagueRow({
  league, isOwner, isSelected, menuOpen, onToggleMenu, onSelect, onShowMembers, onRemove,
}: {
  league: LeagueResponse;
  isOwner: boolean;
  isSelected: boolean;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onSelect: () => void;
  onShowMembers: () => void;
  onRemove: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const nb = league.members.length;

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(league.invite_code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Presse-papiers indisponible (navigateur ancien, contexte non sécurisé) : le code reste lisible
    }
  }

  return (
    <li
      className={`relative flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 rounded-xl border transition-colors ${
        isSelected
          ? "border-blue-400 bg-blue-50 shadow-[inset_4px_0_0_var(--color-blue-500)]"
          : "border-gray-200 bg-white hover:border-gray-300"
      }`}
    >
      {/* Nom + infos */}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 min-w-0">
          <h3 className="font-semibold text-gray-900 truncate">{league.name}</h3>
          {isOwner && <span title="Tu es le fondateur de ce club">👑</span>}
          {isSelected && (
            <span className="shrink-0 text-xs font-medium text-blue-700 bg-blue-100 px-2 py-0.5 rounded-full">
              ✓ Sélectionné
            </span>
          )}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-500">
          <button onClick={onShowMembers} className="hover:text-blue-600 hover:underline underline-offset-2">
            👥 {nb} membre{nb > 1 ? "s" : ""}
          </button>
          {isOwner && (
            <span className="inline-flex items-center gap-1.5">
              <span className="text-gray-400">Code</span>
              {/* Code + petite icône "copier" en haut à droite */}
              <span className="relative inline-block mr-2">
                <span className="font-mono text-gray-700 bg-gray-100 pl-1.5 pr-3 py-0.5 rounded">{league.invite_code}</span>
                <button
                  onClick={copyCode}
                  aria-label={copied ? "Code copié" : "Copier le code"}
                  title={copied ? "Copié !" : "Copier le code"}
                  className={`absolute -top-2 -right-2 w-5 h-5 flex items-center justify-center rounded-full border bg-white shadow-sm transition-colors ${
                    copied ? "border-green-300 text-green-600" : "border-gray-200 text-gray-400 hover:text-blue-600 hover:border-blue-300"
                  }`}
                >
                  {copied ? (
                    <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={3} viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                  ) : (
                    <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                      <rect x="9" y="9" width="11" height="11" rx="2" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 15V5a2 2 0 0 1 2-2h10" />
                    </svg>
                  )}
                </button>
              </span>
            </span>
          )}
        </div>
      </div>

      {/* Actions */}
      <div className="flex items-center gap-1 shrink-0">
        {!isSelected && (
          <button
            onClick={onSelect}
            className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
          >
            Sélectionner
          </button>
        )}
        <div className="relative">
          <button
            onClick={onToggleMenu}
            aria-label="Plus d'actions"
            aria-expanded={menuOpen}
            className={`relative z-20 w-8 h-8 flex items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 ${menuOpen ? "bg-gray-100" : ""}`}
          >
            ⋯
          </button>
          {menuOpen && (
            <div className="absolute right-0 top-full mt-1 z-20 w-48 py-1 bg-white rounded-xl border border-gray-200 shadow-lg">
              <button onClick={onShowMembers} className="w-full text-left px-3 py-2 text-sm text-gray-700 hover:bg-gray-50">
                👥 Voir les membres
              </button>
              <button
                onClick={onRemove}
                className={`w-full text-left px-3 py-2 text-sm hover:bg-red-50 ${isOwner ? "text-red-600" : "text-gray-700"}`}
              >
                {isOwner ? "🗑️ Supprimer le club" : "🚪 Quitter le club"}
              </button>
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

export default function LiguesPage() {
  const { user, loading: authLoading, currentLeague, selectLeague } = useAuth();
  const router = useRouter();

  const [myLeagues, setMyLeagues] = useState<LeagueResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [newName, setNewName] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [actionMsg, setActionMsg] = useState("");
  const [membersModal, setMembersModal] = useState<LeagueResponse | null>(null);
  const [openMenu, setOpenMenu] = useState<string | null>(null); // league_id dont le menu ⋯ est ouvert
  const [confirm, setConfirm] = useState<{ league: LeagueResponse; kind: "delete" | "leave" } | null>(null);
  const [mobileForm, setMobileForm] = useState<"create" | "join" | null>(null); // carte dépliée sur mobile

  const fetchLeagues = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError("");
    try {
      // Un seul appel pour tous les clubs (au lieu d'un par club, ~1s chacun)
      const details = await withRetry(() => leagues.mineDetails(user.token));
      setMyLeagues(details);
      if (currentLeague && !details.some((l) => l.league_id === currentLeague.league_id)) {
        // Le club sélectionné n'est plus dans mes clubs (quitté, supprimé…)
        selectLeague(null);
      }
    } catch {
      setError("Impossible de charger les ski clubs, recharge la page.");
    } finally {
      setLoading(false);
    }
  }, [user, currentLeague, selectLeague]);

  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.push("/login"); return; }
    fetchLeagues();
  }, [user, authLoading, router, fetchLeagues]);

  async function handleCreate(e: React.SyntheticEvent) {
    e.preventDefault();
    if (!user || !newName.trim()) return;
    try {
      await leagues.create(newName.trim(), user.token);
      setNewName("");
      setActionMsg(`Ski Club "${newName.trim()}" créé !`);
      fetchLeagues();
    } catch (err: unknown) {
      setActionMsg(err instanceof Error ? err.message : "Erreur");
    }
  }

  async function handleJoin(e: React.SyntheticEvent) {
    e.preventDefault();
    if (!user || !joinCode.trim()) return;
    try {
      const league = await leagues.join(joinCode.trim(), user.token);
      setJoinCode("");
      setActionMsg(`Tu as rejoint "${league.name}" !`);
      fetchLeagues();
    } catch (err: unknown) {
      setActionMsg(err instanceof Error ? err.message : "Erreur");
    }
  }

  async function handleDelete(league_id: string, name: string) {
    if (!user) return;
    try {
      await leagues.delete(league_id, user.token);
      if (currentLeague?.league_id === league_id) selectLeague(null);
      setActionMsg(`"${name}" a été supprimé.`);
      fetchLeagues();
    } catch (err: unknown) {
      setActionMsg(err instanceof Error ? err.message : "Erreur");
    }
  }

  async function handleLeave(league_id: string, name: string) {
    if (!user) return;
    try {
      await leagues.leave(league_id, user.token);
      if (currentLeague?.league_id === league_id) selectLeague(null);
      setActionMsg(`Tu as quitté "${name}".`);
      fetchLeagues();
    } catch (err: unknown) {
      setActionMsg(err instanceof Error ? err.message : "Erreur");
    }
  }

  if (loading) return (
    <div className="flex justify-center items-center min-h-[60vh] text-gray-400">
      Chargement...
    </div>
  );

  // Mobile : sans aucun club, les deux cartes sont ouvertes (c'est la seule chose à faire)
  const noClubs = myLeagues.length === 0;
  const showCreate = noClubs || mobileForm === "create";
  const showJoin = noClubs || mobileForm === "join";

  return (
    // Largeur resserrée : une ligne de club est courte, sur toute la largeur
    // du site le bouton "Sélectionner" se retrouvait loin du nom du club
    <main className="max-w-4xl mx-auto px-4 py-8">
      <h1 className="text-2xl font-bold text-gray-900 mb-2">🏔️ Mes Ski Clubs</h1>

      {/* Banner si pas de ligue sélectionnée */}
      {!currentLeague && (
        <div className="mb-6 p-4 bg-blue-50 border-l-4 border-blue-400 rounded text-blue-800 text-sm">
          <b>ℹ️ Sélectionne un ski club</b> pour accéder aux pronos, résultats et classements !
        </div>
      )}

      {/* Message retour action */}
      {actionMsg && (
        <div className="mb-4 p-3 bg-green-50 border border-green-200 rounded-lg text-green-700 text-sm">
          {actionMsg}
        </div>
      )}
      {error && (
        <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">
          {error}
        </div>
      )}

      {/* Ordinateur : liste des clubs + colonne Créer / Rejoindre (largeur fixe).
          Mobile : une seule colonne, liste puis formulaires. */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_17rem] lg:items-start">
        {/* Liste des ligues */}
        <section>
          <h2 className="text-lg font-semibold text-gray-700 mb-3">
            🛠️ Mes ski clubs <span className="text-gray-400 font-normal">({myLeagues.length})</span>
          </h2>
          {myLeagues.length === 0 ? (
            <div className="p-6 rounded-xl border border-dashed border-gray-300 bg-white text-center text-gray-500 text-sm">
              Tu ne fais partie d&apos;aucun ski club pour l&apos;instant.
              <br />
              Crée le tien ou rejoins celui de tes amis avec leur code d&apos;invitation.
            </div>
          ) : (
            <ul className="space-y-2">
              {myLeagues.map((league) => (
                <LeagueRow
                  key={league.league_id}
                  league={league}
                  isOwner={league.owner_id === user?.user_id}
                  isSelected={currentLeague?.league_id === league.league_id}
                  menuOpen={openMenu === league.league_id}
                  onToggleMenu={() => setOpenMenu((id) => (id === league.league_id ? null : league.league_id))}
                  onSelect={() => selectLeague({ league_id: league.league_id, name: league.name })}
                  onShowMembers={() => { setOpenMenu(null); setMembersModal(league); }}
                  onRemove={() => {
                    setOpenMenu(null);
                    setConfirm({ league, kind: league.owner_id === user?.user_id ? "delete" : "leave" });
                  }}
                />
              ))}
            </ul>
          )}
        </section>

        {/* Créer / Rejoindre — sur mobile : en haut de page, repliés derrière
            deux boutons (sauf sans aucun club : cartes ouvertes d'office) */}
        <aside className="order-first lg:order-last space-y-4 lg:sticky lg:top-6">
          <div className="grid grid-cols-2 gap-2 lg:hidden">
            <button
              onClick={() => setMobileForm((f) => (f === "create" ? null : "create"))}
              aria-expanded={showCreate}
              className={`px-3 py-2.5 rounded-xl text-sm font-semibold border transition-colors ${
                showCreate
                  ? "bg-violet-600 border-violet-600 text-white"
                  : "bg-violet-50 border-violet-200 text-violet-700"
              }`}
            >
              ＋ Créer un club
            </button>
            <button
              onClick={() => setMobileForm((f) => (f === "join" ? null : "join"))}
              aria-expanded={showJoin}
              className={`px-3 py-2.5 rounded-xl text-sm font-semibold border transition-colors ${
                showJoin
                  ? "bg-emerald-600 border-emerald-600 text-white"
                  : "bg-emerald-50 border-emerald-200 text-emerald-700"
              }`}
            >
              🔑 Rejoindre
            </button>
          </div>

          {/* Créer : violet (distinct du bleu "Sélectionner" et du vert "Rejoindre") */}
          <section className={`${showCreate ? "block" : "hidden"} lg:block relative overflow-hidden p-4 rounded-2xl border border-violet-200 bg-linear-to-br from-violet-50 via-white to-fuchsia-100 shadow-sm`}>
            <span aria-hidden className="pointer-events-none absolute -right-3 -top-4 text-7xl opacity-10 rotate-12 select-none">🏔️</span>
            <div className="relative flex items-center gap-3 mb-3">
              <span className="w-10 h-10 shrink-0 flex items-center justify-center rounded-xl bg-violet-600 text-white text-lg shadow-md shadow-violet-600/30">
                {/* Croix dessinée en blanc : l'emoji ➕ (violet) se fondait dans la pastille */}
                <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={3} viewBox="0 0 24 24" aria-hidden>
                  <path strokeLinecap="round" d="M12 5v14M5 12h14" />
                </svg>
              </span>
              <div>
                <h2 className="font-semibold text-gray-900 leading-tight">Créer un ski club</h2>
                <p className="text-xs text-gray-500">Tu obtiendras un code à partager avec tes amis.</p>
              </div>
            </div>
            <form onSubmit={handleCreate} className="relative space-y-2">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Nom du ski club"
                required
                className="w-full px-3 py-2 border border-violet-200 bg-white rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
              />
              <button
                type="submit"
                className="w-full px-4 py-2 bg-linear-to-r from-violet-600 to-fuchsia-500 text-white rounded-lg text-sm font-semibold shadow-sm hover:from-violet-700 hover:to-fuchsia-600 transition-colors"
              >
                Créer mon club
              </button>
            </form>
          </section>

          {/* Rejoindre : vert, pour bien distinguer les deux actions */}
          <section className={`${showJoin ? "block" : "hidden"} lg:block relative overflow-hidden p-4 rounded-2xl border border-emerald-200 bg-linear-to-br from-emerald-50 via-white to-teal-100 shadow-sm`}>
            <span aria-hidden className="pointer-events-none absolute -right-3 -top-4 text-7xl opacity-10 -rotate-12 select-none">⛷️</span>
            <div className="relative flex items-center gap-3 mb-3">
              <span className="w-10 h-10 shrink-0 flex items-center justify-center rounded-xl bg-emerald-600 text-white text-lg shadow-md shadow-emerald-600/30">
                🔑
              </span>
              <div>
                <h2 className="font-semibold text-gray-900 leading-tight">Rejoindre un ski club</h2>
                <p className="text-xs text-gray-500">Demande le code d&apos;invitation au fondateur du club.</p>
              </div>
            </div>
            <form onSubmit={handleJoin} className="relative space-y-2">
              <input
                type="text"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="Code d'invitation"
                required
                className="w-full px-3 py-2 border border-emerald-200 bg-white rounded-lg text-sm font-mono tracking-wider focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <button
                type="submit"
                className="w-full px-4 py-2 bg-linear-to-r from-emerald-600 to-teal-500 text-white rounded-lg text-sm font-semibold shadow-sm hover:from-emerald-700 hover:to-teal-600 transition-colors"
              >
                Rejoindre
              </button>
            </form>
          </section>
        </aside>
      </div>

      {/* Fermeture du menu ⋯ au clic ailleurs */}
      {openMenu && <div className="fixed inset-0 z-10" onClick={() => setOpenMenu(null)} />}

      {/* Confirmation suppression / départ */}
      {confirm && (
        <div
          className="fixed inset-0 bg-black/30 z-40 flex items-center justify-center px-4"
          onClick={() => setConfirm(null)}
        >
          <div
            role="dialog"
            className="bg-white rounded-2xl shadow-xl max-w-sm w-full p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-semibold text-gray-900 mb-2">
              {confirm.kind === "delete" ? `Supprimer « ${confirm.league.name} » ?` : `Quitter « ${confirm.league.name} » ?`}
            </h3>
            <p className="text-sm text-gray-600 mb-4">
              {confirm.kind === "delete"
                ? `Le club sera supprimé pour ses ${confirm.league.members.length} membres. Cette action est définitive.`
                : "Tu pourras le rejoindre à nouveau avec son code d'invitation."}
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setConfirm(null)}
                className="px-4 py-2 text-sm border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50"
              >
                Annuler
              </button>
              <button
                onClick={() => {
                  const { league, kind } = confirm;
                  setConfirm(null);
                  if (kind === "delete") handleDelete(league.league_id, league.name);
                  else handleLeave(league.league_id, league.name);
                }}
                className="px-4 py-2 text-sm bg-red-600 text-white rounded-lg hover:bg-red-700"
              >
                {confirm.kind === "delete" ? "Supprimer" : "Quitter"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modale liste des membres */}
      {membersModal && (
        <div
          className="fixed inset-0 bg-black/30 z-40 flex items-center justify-center px-4"
          onClick={() => setMembersModal(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-xl max-w-sm w-full max-h-[70vh] overflow-y-auto p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold text-gray-900">
                👥 Membres de {membersModal.name} ({membersModal.members.length})
              </h3>
              <button
                onClick={() => setMembersModal(null)}
                className="p-1 text-gray-400 hover:text-gray-600"
                aria-label="Fermer"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <ul className="space-y-1.5">
              {membersModal.members.map((m) => (
                <li key={m.user_id} className="text-sm text-gray-700 px-3 py-1.5 bg-gray-50 rounded-lg">
                  {m.username}
                  {m.user_id === membersModal.owner_id && " 👑"}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </main>
  );
}
