"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import { useSeason } from "@/context/SeasonContext";
import { calendar, DataStatus, invalidateApiCache, LiveRace, RecentResult } from "@/lib/api";
import InstallPrompt from "@/components/InstallPrompt";

const GENDER_LABEL: Record<string, string> = { Men: "H", Women: "F" };
const SEEN_RESULTS_KEY = "seenOfficialResults";
const POLL_MS = 5 * 60 * 1000;

function readSeen(): string[] {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(SEEN_RESULTS_KEY) ?? "[]");
  } catch {
    return [];
  }
}

function raceLabel(r: { discipline_display: string; gender: string }) {
  return `${r.discipline_display} ${GENDER_LABEL[r.gender] ?? r.gender}`;
}

/**
 * Notifications de course, sur toutes les pages (saison en cours) :
 *  - bandeau permanent en bas de page pendant une course en direct (pas de
 *    fermeture : il disparaît tout seul à l'arrivée) ;
 *  - bottom sheet "Nouveaux résultats disponibles" quand une course passe
 *    OFFICIAL — vue une fois par course (localStorage), proposée 24h.
 */
export default function RaceNotifications() {
  const { user, currentLeague, hasPronos } = useAuth();
  const { defaultSeason } = useSeason();
  const [status, setStatus] = useState<DataStatus | null>(null);
  const [seen, setSeen] = useState<string[]>(readSeen);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const load = () =>
      calendar.status(user.token, defaultSeason.code)
        .then((s) => { if (!cancelled) setStatus(s); })
        .catch(() => { /* facultatif : silencieux en cas d'erreur */ });
    load();
    const id = setInterval(load, POLL_MS);
    return () => { cancelled = true; clearInterval(id); };
  }, [user, defaultSeason.code]);

  if (!user) return null;

  const canSeeClub = !!currentLeague && hasPronos;
  const live = status?.live ?? [];
  const newResults = (status?.recent_results ?? []).filter((r) => !seen.includes(r.race_id));

  function markSeen() {
    // On ne garde que les courses encore dans la fenêtre, pour ne pas faire grossir la liste
    const recentIds = (status?.recent_results ?? []).map((r) => r.race_id);
    const next = [...new Set([...seen.filter((id) => recentIds.includes(id)), ...recentIds])];
    localStorage.setItem(SEEN_RESULTS_KEY, JSON.stringify(next));
    setSeen(next);
  }

  return (
    <>
      {live.length > 0 && <LiveBar races={live} canSeeClub={canSeeClub} />}
      {newResults.length > 0 && (
        <ResultsSheet results={newResults} canSeeClub={canSeeClub} onClose={markSeen} />
      )}
      {/* Proposition d'installation : jamais en même temps que les nouveaux résultats */}
      {newResults.length === 0 && <InstallPrompt />}
    </>
  );
}

// ── Bandeau permanent "En direct" ───────────────────────────

function LiveBar({ races, canSeeClub }: { races: LiveRace[]; canSeeClub: boolean }) {
  return (
    <>
      {/* Réserve la hauteur du bandeau en fin de page, en blanc : placé juste
          après le footer, il le prolonge jusqu'au bandeau (pas de bande grise) */}
      <div className="bg-white pb-[env(safe-area-inset-bottom)]" aria-hidden>
        <div style={{ height: `${races.length * 2.75 + 1.5}rem` }} />
      </div>
      <div className="fixed inset-x-0 bottom-0 z-40 bg-white/95 backdrop-blur border-t border-gray-200 shadow-[0_-4px_12px_rgba(0,0,0,0.06)] pb-[env(safe-area-inset-bottom)]">
        <div className="max-w-7xl mx-auto px-4 py-2.5 flex items-center gap-3">
          <div className="min-w-0 flex-1 text-sm leading-snug space-y-1.5">
            {races.map((r) => (
              <div key={r.race_id} className="flex items-start gap-2.5">
                <span className="relative flex h-2.5 w-2.5 shrink-0 mt-1.5">
                  <span className="absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75 animate-ping" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-green-500" />
                </span>
                <div className="min-w-0">
                  <p className="truncate">
                    <span className="font-semibold text-gray-900">En direct · {raceLabel(r)}</span>
                    <span className="text-gray-500"> · {r.location}</span>
                  </p>
                  <p className="truncate text-gray-500">
                    Ton prono :{" "}
                    {r.my_pick_name
                      ? <strong className="text-gray-700">{r.my_pick_name}</strong>
                      : <span className="text-gray-400">aucun</span>}
                  </p>
                </div>
              </div>
            ))}
          </div>
          {canSeeClub && (
            <Link
              href="/ligue/pronostics?vue=courses"
              className="shrink-0 whitespace-nowrap px-3 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
            >
              Pronos du club
            </Link>
          )}
        </div>
      </div>
    </>
  );
}

// ── Bottom sheet "Nouveaux résultats disponibles" ──────────

function ResultsSheet({
  results, canSeeClub, onClose,
}: { results: RecentResult[]; canSeeClub: boolean; onClose: () => void }) {
  return (
    // Au-dessus du bandeau "En direct" s'il est affiché en même temps
    <div className="fixed inset-x-0 bottom-0 z-50 flex justify-center px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pointer-events-none">
      <div
        role="dialog"
        aria-label="Nouveaux résultats disponibles"
        className="pointer-events-auto w-full max-w-md bg-white rounded-2xl shadow-2xl border border-gray-200 p-4 animate-[slideUp_0.3s_ease-out]"
      >
        <div className="flex items-start justify-between gap-3">
          <p className="font-semibold text-gray-900">✅ Nouveaux résultats disponibles</p>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="shrink-0 -mt-1 -mr-1 p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100"
          >
            ✕
          </button>
        </div>

        <ul className="mt-2 space-y-2 max-h-[45vh] overflow-y-auto">
          {results.map((r) => (
            <li key={r.race_id} className="text-sm rounded-xl bg-gray-50 px-3 py-2">
              <p className="text-gray-800">
                <span className="font-medium">{raceLabel(r)}</span>
                <span className="text-gray-500"> · {r.location}</span>
              </p>
              {r.winner_name && <p className="text-gray-600">🏆 Vainqueur : <strong>{r.winner_name}</strong></p>}
              <p className="text-gray-600">
                {!r.my_pick_name ? (
                  <span className="text-gray-400">Tu n&apos;avais pas pronostiqué cette course</span>
                ) : r.my_points ? (
                  <>Ton prono : {r.my_pick_name} → <strong className="text-green-600">+{r.my_points} pts 🎉</strong></>
                ) : (
                  <>Ton prono : {r.my_pick_name} <span className="text-gray-400">✗</span></>
                )}
              </p>
            </li>
          ))}
        </ul>

        <Link
          href={canSeeClub ? "/ligue/classement" : "/mes-resultats"}
          onClick={() => {
            // Le classement en cache peut dater d'avant ces résultats
            invalidateApiCache("/classement", "/score", "/calendar");
            onClose();
          }}
          className="mt-3 block text-center px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
        >
          {canSeeClub ? "Voir le classement du club" : "Voir mes résultats"}
        </Link>
      </div>
    </div>
  );
}
