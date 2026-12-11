"use client";

import { useState, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import {
  pronostics, leagues, athletes, racePronostics,
  PronosticsResponse, AthleteResponse, LeagueRacePronosticsResponse, LeagueRacePronostics,
  LeagueVenuePronostics, LeagueRaceStatus,
} from "@/lib/api";
import { useSeason } from "@/context/SeasonContext";
import { getPronosDeadline } from "@/lib/season";
import SeasonGuard from "@/components/SeasonGuard";
import Flag from "@/components/Flag";
import RaceStatusBadge from "@/components/RaceStatusBadge";

type View = "saison" | "courses";
type Mode = "top5h" | "top5f" | "globesh" | "globesf";

const VIEWS: { key: View; label: string }[] = [
  { key: "saison",  label: "🏔️ Saison" },
  { key: "courses", label: "🎯 Courses" },
];

const GENDER_LABEL: Record<string, string> = { Men: "H", Women: "F" };

const MODES: { key: Mode; label: string; icon: string }[] = [
  { key: "top5h",   label: "Top 5 Hommes", icon: "🧔" },
  { key: "top5f",   label: "Top 5 Femmes", icon: "👩" },
  { key: "globesh", label: "Globes Hommes", icon: "🌍" },
  { key: "globesf", label: "Globes Femmes", icon: "🌍" },
];

const RANK_STYLES = [
  { bg: "bg-yellow-400", text: "text-yellow-900", label: "1er" },
  { bg: "bg-gray-300",   text: "text-gray-700",   label: "2e"  },
  { bg: "bg-amber-600",  text: "text-amber-50",   label: "3e"  },
  { bg: "bg-gray-100",   text: "text-gray-500",   label: "4e"  },
  { bg: "bg-gray-100",   text: "text-gray-500",   label: "5e"  },
];

const GLOBE_COLS = [
  { icon: "⚡", label: "Sprint"     },
  { icon: "🎿", label: "Poursuite"  },
  { icon: "🎯", label: "Individuel" },
  { icon: "🏁", label: "Mass Start" },
];

function AthleteCell({ ibuId, map }: { ibuId: string; map: Record<string, AthleteResponse> }) {
  const a = map[ibuId];
  if (!a) return <span className="text-gray-300">—</span>;
  return (
    <span className="inline-flex items-center gap-1.5">
      <Flag nation={a.nation} />
      {a.family_name} {a.given_name}
    </span>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg className={`w-4 h-4 shrink-0 text-gray-400 transition-transform ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
    </svg>
  );
}

function venueStatus(venue: LeagueVenuePronostics): LeagueRaceStatus {
  if (venue.races.every((r) => r.status === "terminee")) return "terminee";
  if (venue.races.every((r) => r.status === "a_venir")) return "a_venir";
  // Toutes courues, mais au moins une pas encore homologuée
  if (venue.races.every((r) => r.status === "terminee" || r.status === "provisoire")) return "provisoire";
  return "en_cours";
}

function formatDateRange(start: string, end: string): string {
  const s = new Date(start);
  const e = new Date(end);
  if (start === end) return e.toLocaleDateString("fr-FR", { day: "numeric", month: "long" });
  if (s.getMonth() === e.getMonth()) return `${s.getDate()}–${e.toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}`;
  return `${s.toLocaleDateString("fr-FR", { day: "numeric", month: "short" })} – ${e.toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}`;
}

function RaceRow({
  race, nbMembers, myUserId, defaultOpen,
}: { race: LeagueRacePronostics; nbMembers: number; myUserId?: string; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const start = new Date(race.start_time);
  const date = start.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
  const time = start.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  const provisional = race.status === "provisoire";
  const nbCorrect = race.winner_ibu_id ? race.picks.filter((p) => p.ibu_id === race.winner_ibu_id).length : 0;
  // Moi en premier, puis ordre alphabétique
  const picks = [...race.picks].sort((a, b) =>
    a.user_id === myUserId ? -1 : b.user_id === myUserId ? 1 : a.username.localeCompare(b.username)
  );

  return (
    <div className="border-b border-gray-100 last:border-0">
      <button onClick={() => setOpen((v) => !v)} className="w-full flex items-center gap-3 px-4 py-2.5 text-left hover:bg-gray-50 transition-colors">
        <span className="flex flex-col w-20 shrink-0">
          <span className="text-xs text-gray-500">{date}</span>
          <span className="text-xs text-gray-300 font-mono">{time}</span>
        </span>
        <span className="text-sm font-medium text-gray-800 min-w-0 truncate">
          {race.discipline_display} {GENDER_LABEL[race.gender] ?? race.gender}
        </span>
        <RaceStatusBadge status={race.status} className="ml-auto" />
        <Chevron open={open} />
      </button>

      {open && (
        <div className="px-4 pb-3">
          {race.status === "a_venir" ? (
            <p className="text-sm text-gray-400 px-1">🔒 Les pronos du ski club seront visibles au départ de la course.</p>
          ) : (
            <div className="rounded-xl border border-gray-100 overflow-hidden">
              <p className="px-4 py-2 bg-gray-50 text-xs">
                {race.winner_name ? (
                  <span className="text-gray-600">
                    🏆 Vainqueur{provisional ? " provisoire" : ""} : <strong>{race.winner_name}</strong> · {nbCorrect} bon{nbCorrect > 1 ? "s" : ""} prono{nbCorrect > 1 ? "s" : ""}
                  </span>
                ) : (
                  <span className="text-gray-400">
                    {race.status === "en_cours" ? "🔴 Course en direct — résultats dès l'arrivée" : "⏳ Résultats pas encore disponibles"}
                  </span>
                )}
                <span className="text-gray-400"> · {race.picks.length}/{nbMembers} membres ont pronostiqué</span>
              </p>
              {picks.length === 0 ? (
                <p className="px-4 py-2.5 text-sm text-gray-400">Aucun membre n&apos;a pronostiqué cette course.</p>
              ) : (
                <ul className="divide-y divide-gray-50">
                  {picks.map((p) => {
                    const isMe = p.user_id === myUserId;
                    const correct = !!race.winner_ibu_id && p.ibu_id === race.winner_ibu_id;
                    return (
                      <li key={p.user_id} className={`flex items-center gap-3 px-4 py-2 text-sm ${correct ? "bg-green-50/60" : isMe ? "bg-blue-50" : ""}`}>
                        <span className={`w-28 sm:w-40 shrink-0 truncate ${isMe ? "font-semibold text-gray-800" : "text-gray-600"}`}>
                          {p.username}
                          {isMe && <span className="ml-1.5 px-1.5 py-0.5 rounded text-xs bg-blue-600 text-white font-semibold">Moi</span>}
                        </span>
                        <span className="inline-flex items-center gap-1.5 min-w-0">
                          {p.nation && <Flag nation={p.nation} />}
                          <span className={`truncate ${correct ? "text-green-700 font-medium" : "text-gray-800"}`}>{p.name}</span>
                        </span>
                        {correct && (
                          <span
                            className={`ml-auto shrink-0 text-xs font-medium ${provisional ? "text-amber-700" : "text-green-600"}`}
                            title={provisional ? "Points provisoires, confirmés à l'homologation des résultats" : undefined}
                          >
                            {provisional ? "⏳ +10 pts" : "✅ +10 pts"}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function VenueSection({
  venue, nbMembers, myUserId, defaultOpen, focusRaceId,
}: {
  venue: LeagueVenuePronostics; nbMembers: number; myUserId?: string; defaultOpen: boolean; focusRaceId: string | null;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const status = venueStatus(venue);

  return (
    <div className={`bg-white rounded-2xl border shadow-sm overflow-hidden ${status === "en_cours" ? "border-blue-300 ring-1 ring-blue-200" : "border-gray-200"}`}>
      <button
        onClick={() => setOpen((v) => !v)}
        className={`w-full flex items-center gap-3 px-5 py-3 text-left transition-colors ${status === "en_cours" ? "bg-blue-50" : "hover:bg-gray-50"}`}
      >
        <span className="min-w-0">
          <span className="block font-semibold text-gray-900 truncate">📍 {venue.location}</span>
          <span className="block text-xs text-gray-500">{formatDateRange(venue.start_date, venue.end_date)} · {venue.races.length} course{venue.races.length > 1 ? "s" : ""}</span>
        </span>
        <RaceStatusBadge status={status} className="ml-auto" />
        <Chevron open={open} />
      </button>
      {open && (
        <div className="border-t border-gray-100">
          {venue.races.map((race) => (
            <RaceRow
              key={race.race_id}
              race={race}
              nbMembers={nbMembers}
              myUserId={myUserId}
              defaultOpen={race.status === "en_cours" || race.status === "provisoire" || race.race_id === focusRaceId}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** Course commencée la plus récente — ouverte par défaut, avec son week-end. */
function lastStartedRace(venues: LeagueVenuePronostics[]): { venueId: string; raceId: string } | null {
  let last: { venueId: string; raceId: string; start: string } | null = null;
  for (const v of venues) {
    for (const r of v.races) {
      if (r.status !== "a_venir" && (!last || r.start_time > last.start)) {
        last = { venueId: v.event_id, raceId: r.race_id, start: r.start_time };
      }
    }
  }
  return last;
}

// Wrapper Suspense (requis pour useSearchParams en App Router)
export default function PronosSkiClubPage() {
  return (
    <Suspense fallback={<div className="flex justify-center items-center min-h-[60vh] text-gray-400">Chargement...</div>}>
      <PronosSkiClubContent />
    </Suspense>
  );
}

function PronosSkiClubContent() {
  const { user, loading: authLoading, currentLeague } = useAuth();
  const { selected } = useSeason();
  const router = useRouter();

  const [data, setData] = useState<PronosticsResponse[]>([]);
  const [athMap, setAthMap] = useState<Record<string, AthleteResponse>>({});
  // ?vue=courses → ouverture directe sur l'onglet Courses (lien de la bottom
  // sheet "En direct")
  const searchParams = useSearchParams();
  const [view, setView] = useState<View>(searchParams.get("vue") === "courses" ? "courses" : "saison");
  const [mode, setMode] = useState<Mode>("top5h");
  const [loading, setLoading] = useState(true);
  // Pronos course, chargés à la première ouverture de l'onglet — `key` identifie
  // le couple ski club/saison chargé, pour recharger si l'un des deux change
  const [courses, setCourses] = useState<{ key: string; data: LeagueRacePronosticsResponse | null; error: string } | null>(null);
  const coursesKey = currentLeague ? `${currentLeague.league_id}-${selected.code}` : "";
  const coursesLoading = view === "courses" && !!coursesKey && courses?.key !== coursesKey;

  useEffect(() => {
    if (view !== "courses" || !user || !currentLeague || courses?.key === coursesKey) return;
    racePronostics.league(currentLeague.league_id, user.token, selected.code)
      .then((data) => setCourses({ key: coursesKey, data, error: "" }))
      .catch((e: unknown) => setCourses({ key: coursesKey, data: null, error: e instanceof Error ? e.message : "Erreur de chargement" }));
  }, [view, user, currentLeague, selected.code, coursesKey, courses?.key]);

  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.push("/login"); return; }

    async function load() {
      try {
        const [all, ath] = await Promise.all([pronostics.all(user!.token, selected.code), athletes.list(undefined, selected.code)]);
        const map: Record<string, AthleteResponse> = {};
        (ath as AthleteResponse[]).forEach((a) => { map[a.ibu_id] = a; });
        setAthMap(map);

        if (currentLeague) {
          const league = await leagues.get(currentLeague.league_id, user!.token);
          const memberIds = new Set(league.members.map((m) => m.user_id));
          setData(all.filter((p) => memberIds.has(p.user_id)));
        } else {
          setData(all);
        }
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [user, authLoading, currentLeague, router, selected.code]);

  // Trier : moi en premier
  const sorted = [...data].sort((a, b) =>
    a.user_id === user?.user_id ? -1 : b.user_id === user?.user_id ? 1 : 0
  );

  const deadline = getPronosDeadline(selected.code);
  const deadlinePassed = deadline !== null && new Date() > deadline;

  if (loading) return (
    <div className="flex justify-center items-center min-h-[60vh] text-gray-400">Chargement...</div>
  );

  return (
    <SeasonGuard>
    <main className="max-w-7xl mx-auto px-4 py-8">
      {/* Titre + sélecteur Saison / Courses */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">🏔️ Les Pronos du Ski Club</h1>
          {currentLeague && view === "saison" && deadlinePassed && (
            <p className="text-sm text-gray-500 mt-1">
              {currentLeague.name} · {data.length} joueur{data.length > 1 ? "s" : ""}
            </p>
          )}
          {currentLeague && view === "courses" && (
            <p className="text-sm text-gray-500 mt-1">{currentLeague.name}</p>
          )}
        </div>
        <div className="flex bg-gray-100 p-1 rounded-xl gap-1">
          {VIEWS.map(({ key, label: vLabel }) => (
            <button
              key={key}
              onClick={() => setView(key)}
              className={`px-5 py-2 rounded-lg text-sm font-medium transition-colors ${
                view === key ? "bg-white shadow text-blue-600" : "text-gray-500 hover:text-gray-700"
              }`}
            >
              {vLabel}
            </button>
          ))}
        </div>
      </div>

      {!currentLeague && (
        <div className="mb-6 p-4 bg-blue-50 border-l-4 border-blue-400 rounded-xl text-blue-800 text-sm">
          <b>ℹ️</b> Sélectionne un ski club pour voir les pronos de ta ligue.
        </div>
      )}

      {/* ── Vue Courses ── */}
      {view === "courses" && currentLeague && (
        <>
          <p className="mb-4 text-sm text-gray-500">
            🔒 Les pronos des membres d&apos;une course deviennent visibles dès son départ — recharge la page pour mettre à jour les statuts.
          </p>
          {coursesLoading ? (
            <div className="space-y-4">
              {[...Array(3)].map((_, i) => <div key={i} className="h-32 bg-gray-100 rounded-2xl animate-pulse" />)}
            </div>
          ) : courses?.error ? (
            <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700">{courses.error}</div>
          ) : !courses?.data || courses.data.venues.length === 0 ? (
            <div className="text-center py-16 text-gray-400">
              <p className="text-4xl mb-3">📅</p>
              <p className="text-sm">Aucune course au calendrier pour cette saison.</p>
            </div>
          ) : (() => {
            const { venues, nb_members } = courses.data;
            const focus = lastStartedRace(venues);
            // Week-end ouvert par défaut : celui en cours, sinon celui de la dernière course
            // commencée, sinon (avant la 1ère course) le premier de la saison
            const openVenueId =
              venues.find((v) => venueStatus(v) === "en_cours")?.event_id ??
              focus?.venueId ??
              venues[0].event_id;
            return (
              <div className="space-y-4">
                {venues.map((venue) => (
                  <VenueSection
                    key={`${coursesKey}-${venue.event_id}`}
                    venue={venue}
                    nbMembers={nb_members}
                    myUserId={user?.user_id}
                    defaultOpen={venue.event_id === openVenueId}
                    focusRaceId={focus?.raceId ?? null}
                  />
                ))}
              </div>
            );
          })()}
        </>
      )}

      {/* ── Vue Saison ── */}
      {view === "saison" && (
      <>
      {currentLeague && !deadlinePassed && (
        <div className="mb-6 p-4 bg-amber-50 border-l-4 border-amber-400 rounded-xl text-amber-800 text-sm">
          <b>🔒</b> Les pronos des autres joueurs restent masqués jusqu&apos;à la deadline de la saison — seuls les tiens sont affichés ci-dessous.
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 mb-6">
        {MODES.map(({ key, label: mLabel, icon }) => (
          <button
            key={key}
            onClick={() => setMode(key)}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium transition-colors border ${
              mode === key
                ? "bg-blue-600 text-white border-blue-600 shadow-sm"
                : "bg-white text-gray-600 border-gray-200 hover:border-blue-300 hover:text-blue-600"
            }`}
          >
            <span>{icon}</span> {mLabel}
          </button>
        ))}
      </div>

      {sorted.length === 0 ? (
        <div className="text-center py-16 text-gray-400">
          <p className="text-4xl mb-3">📭</p>
          <p className="text-sm">Aucun pronostic enregistré pour l&apos;instant.</p>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200">
                  <th className="text-left px-5 py-3 font-semibold text-gray-600">Joueur</th>

                  {(mode === "top5h" || mode === "top5f") && RANK_STYLES.map(({ bg, text, label: rl }) => (
                    <th key={rl} className="px-3 py-3">
                      <span className={`inline-flex items-center justify-center w-8 h-8 rounded-full ${bg} ${text} text-xs font-bold`}>
                        {rl}
                      </span>
                    </th>
                  ))}

                  {(mode === "globesh" || mode === "globesf") && GLOBE_COLS.map(({ icon, label: gl }) => (
                    <th key={gl} className="px-4 py-3 text-left font-medium text-gray-600">
                      <span className="mr-1">{icon}</span>{gl}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {sorted.map((p) => {
                  const isMe = p.user_id === user?.user_id;
                  const cells =
                    mode === "top5h"   ? [p.top5_h.p1, p.top5_h.p2, p.top5_h.p3, p.top5_h.p4, p.top5_h.p5] :
                    mode === "top5f"   ? [p.top5_f.p1, p.top5_f.p2, p.top5_f.p3, p.top5_f.p4, p.top5_f.p5] :
                    mode === "globesh" ? [p.globes.sprint_h, p.globes.pursuit_h, p.globes.individual_h, p.globes.mass_start_h] :
                                        [p.globes.sprint_f, p.globes.pursuit_f, p.globes.individual_f, p.globes.mass_start_f];

                  return (
                    <tr key={p.user_id} className={isMe ? "bg-blue-50" : "hover:bg-gray-50"}>
                      <td className="px-5 py-3 font-medium text-gray-800">
                        <div className="flex items-center gap-2">
                          {p.username}
                          {isMe && (
                            <span className="px-1.5 py-0.5 rounded text-xs bg-blue-600 text-white font-semibold">
                              Moi
                            </span>
                          )}
                        </div>
                      </td>
                      {cells.map((id, i) => (
                        <td key={i} className="px-4 py-3 text-gray-700">
                          <AthleteCell ibuId={id} map={athMap} />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
      </>
      )}
    </main>
    </SeasonGuard>
  );
}
