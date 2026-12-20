"use client";

import { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import {
  pronostics, leagues, athletes, racePronostics, standings,
  PronosticsResponse, AthleteResponse, LeagueRacePronosticsResponse, LeagueRacePronostics,
  LeagueVenuePronostics, LeagueRaceStatus, LeagueMember, StandingsResponse,
} from "@/lib/api";
import { useSeason } from "@/context/SeasonContext";
import { getPronosDeadline } from "@/lib/season";
import { realTop10, ordinal } from "@/lib/seasonPicks";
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
  { bg: "bg-white",      text: "text-gray-600",   label: "4e"  },
  { bg: "bg-white",      text: "text-gray-600",   label: "5e"  },
];

const GLOBE_COLS = [
  { icon: "⚡", label: "Sprint",     discipline: "sprint"     },
  { icon: "🎿", label: "Poursuite",  discipline: "pursuit"    },
  { icon: "🎯", label: "Individuel", discipline: "individual" },
  { icon: "🏁", label: "Mass Start", discipline: "mass_start" },
];

type Hit = "exact" | "top10" | null;

const HIT_STYLES: Record<"exact" | "top10", string> = {
  exact: "text-green-600",
  top10: "text-sky-600",
};

/** Athlète pronostiqué : nom en gras, prénom dessous. `realRank` rappelle
 * la vraie place au classement, dans la couleur de `hit`. */
function AthleteCell({ ibuId, map, hit = null, realRank }: {
  ibuId: string | undefined; map: Record<string, AthleteResponse>; hit?: Hit; realRank?: number;
}) {
  const a = ibuId ? map[ibuId] : undefined;
  if (!a) return <span className="px-2 text-gray-300">—</span>;
  return (
    <span className="inline-flex items-center gap-2 px-2 py-1">
      <Flag nation={a.nation} />
      <span className="whitespace-nowrap leading-tight">
        <span className="block font-semibold text-gray-900">{a.family_name}</span>
        <span className="block text-xs text-gray-500">{a.given_name}</span>
      </span>
      {hit && realRank && (
        <span title="Place réelle au classement" className={`ml-1 text-sm font-bold ${HIT_STYLES[hit]}`}>
          {ordinal(realRank)}
        </span>
      )}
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

/** Mon résultat sur la ligne de la course, en toutes lettres (mêmes libellés
 * que dans Calendrier & Résultats). */
function MyOutcome({ result, provisional }: { result: "correct" | "wrong" | "none"; provisional: boolean }) {
  const { label, style } = {
    correct: { label: "🎉 +10 pts",    style: "bg-green-100 text-green-800 border-green-200" },
    wrong:   { label: "Prono raté",   style: "bg-gray-100 text-gray-600 border-gray-200" },
    none:    { label: "Pas de prono", style: "border-dashed border-gray-300 text-gray-400" },
  }[result];
  return (
    <span
      title={provisional ? "Résultat provisoire, confirmé à l'homologation" : undefined}
      className={`shrink-0 whitespace-nowrap leading-none text-xs font-medium px-2 py-1 rounded-full border ${style}`}
    >
      {label}
    </span>
  );
}

/** Encadré « 10/11 ont pronostiqué », commun aux vues Saison et Courses. */
function Participation({ nbPicks, nbMembers }: { nbPicks: number; nbMembers: number }) {
  const participation = nbMembers > 0 ? Math.min(100, (nbPicks / nbMembers) * 100) : 0;
  return (
    <div className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2.5 text-blue-900">
      <p className="flex flex-wrap items-baseline gap-x-1.5">
        <span aria-hidden>👥</span>
        <span className="text-2xl font-bold leading-none tabular-nums">
          {nbPicks}<span className="text-base font-semibold text-blue-900/60">/{nbMembers}</span>
        </span>
        <span className="text-sm font-medium">{nbPicks > 1 ? "ont" : "a"} pronostiqué</span>
      </p>
      <div className="mt-2.5 h-1.5 rounded-full bg-blue-200 overflow-hidden">
        <div className="h-full rounded-full bg-blue-500" style={{ width: `${participation}%` }} />
      </div>
    </div>
  );
}

/** Bilan du club en tête d'une course dépliée : bons pronos (dès que le
 * vainqueur est connu) et participation. */
function RaceSummary({ race, nbCorrect, nbMembers }: { race: LeagueRacePronostics; nbCorrect: number; nbMembers: number }) {
  const provisional = race.status === "provisoire";
  return (
    <div className="grid grid-cols-2 gap-2 mb-2">
      {race.winner_ibu_id ? (
        <div className={`rounded-xl border px-3 py-2.5 ${nbCorrect > 0 ? "bg-green-100 border-green-200 text-green-900" : "bg-gray-100 border-gray-200 text-gray-600"}`}>
          <p className="flex flex-wrap items-baseline gap-x-1.5">
            <span aria-hidden>🎯</span>
            <span className="text-2xl font-bold leading-none tabular-nums">{nbCorrect}</span>
            <span className="text-sm font-medium">bon{nbCorrect > 1 ? "s" : ""} prono{nbCorrect > 1 ? "s" : ""}</span>
          </p>
          <p className="mt-1.5 text-xs opacity-80">
            {nbCorrect > 0 ? "+10 pts chacun" : "Personne n'a trouvé"}{provisional ? " (provisoire)" : ""}
          </p>
        </div>
      ) : (
        <div className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 flex items-center text-sm text-gray-600">
          {race.status === "en_cours" ? "🔴 Course en direct, résultats dès l'arrivée" : "⏳ Résultats pas encore disponibles"}
        </div>
      )}
      <Participation nbPicks={race.picks.length} nbMembers={nbMembers} />
    </div>
  );
}

function RaceRow({
  race, nbMembers, myUserId, defaultOpen, athMap,
}: { race: LeagueRacePronostics; nbMembers: number; myUserId?: string; defaultOpen: boolean; athMap: Record<string, AthleteResponse> }) {
  const [open, setOpen] = useState(defaultOpen);
  const start = new Date(race.start_time);
  const date = start.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
  const time = start.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  const provisional = race.status === "provisoire";
  const nbCorrect = race.winner_ibu_id ? race.picks.filter((p) => p.ibu_id === race.winner_ibu_id).length : 0;
  const myPick = race.picks.find((p) => p.user_id === myUserId);
  const myResult = !myPick ? "none" : myPick.ibu_id === race.winner_ibu_id ? "correct" : "wrong";
  const winnerNation = race.winner_ibu_id ? athMap[race.winner_ibu_id]?.nation : undefined;
  // Invitation explicite à déplier, dès que les pronos du club sont visibles
  const toggleLabel = race.status === "a_venir" || race.picks.length === 0 ? null
    : open ? "Masquer les pronos" : "Voir les pronos";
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
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-gray-800 truncate">
            {race.discipline_display} {GENDER_LABEL[race.gender] ?? race.gender}
          </span>
          {race.winner_ibu_id && (
            <span className="flex items-center gap-1.5 mt-0.5 text-sm text-gray-600">
              <span role="img" aria-label="Vainqueur">🏆</span>
              {winnerNation && <Flag nation={winnerNation} />}
              <span className="truncate">{race.winner_name ?? race.winner_ibu_id}</span>
            </span>
          )}
        </span>
        <span className="shrink-0 flex flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-2">
          {race.status === "terminee" ? (
            // Sans le ✅ du badge commun, qu'on confondrait avec un bon prono
            <span title="Résultats officiels." className="whitespace-nowrap leading-none text-xs font-medium px-2 py-1 rounded-full bg-gray-100 text-gray-500">
              Terminée
            </span>
          ) : (
            <RaceStatusBadge status={race.status} />
          )}
          {race.winner_ibu_id && <MyOutcome result={myResult} provisional={provisional} />}
        </span>
        {toggleLabel && (
          <span className="hidden sm:block w-36 shrink-0 text-center text-xs font-medium px-3 py-1.5 rounded-full border border-blue-200 bg-blue-50 text-blue-700">
            {toggleLabel}
          </span>
        )}
        {/* Ordinateur : la pastille suffit ; chevron seulement sur mobile, ou sans pastille */}
        <span className={toggleLabel ? "sm:hidden" : ""}><Chevron open={open} /></span>
      </button>

      {open && (
        <div className="px-4 pb-3">
          {race.status === "a_venir" ? (
            <p className="text-sm text-gray-400 px-1">🔒 Les pronos du ski club seront visibles au départ de la course.</p>
          ) : (
            <>
            <RaceSummary race={race} nbCorrect={nbCorrect} nbMembers={nbMembers} />
            <div className="rounded-xl border border-gray-100 overflow-hidden">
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
            </>
          )}
        </div>
      )}
    </div>
  );
}

function VenueSection({
  venue, nbMembers, myUserId, defaultOpen, focusRaceId, athMap,
}: {
  athMap: Record<string, AthleteResponse>;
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
        <RaceStatusBadge status={status} label={status === "terminee" ? "✅ Terminé" : undefined} className="ml-auto" />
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
              athMap={athMap}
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
  const { selected, defaultSeason } = useSeason();
  const router = useRouter();

  const [data, setData] = useState<PronosticsResponse[]>([]);
  // Tous les membres du club, y compris ceux qui n'ont pas fait de pronos
  const [members, setMembers] = useState<LeagueMember[]>([]);
  // Classements IBU réels, pour comparer les pronos saison
  const [real, setReal] = useState<{ season: string; men: StandingsResponse; women: StandingsResponse } | null>(null);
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
          setMembers(league.members);
        } else {
          setData(all);
        }
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [user, authLoading, currentLeague, router, selected.code]);

  // À part du chargement principal : si l'IBU ne répond pas, le tableau
  // s'affiche quand même, simplement sans couleurs.
  useEffect(() => {
    if (view !== "saison" || real?.season === selected.code) return;
    let cancelled = false;
    Promise.all([standings.get("Men", selected.code), standings.get("Women", selected.code)])
      .then(([men, women]) => { if (!cancelled) setReal({ season: selected.code, men, women }); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [view, selected.code, real?.season]);

  // Trier : moi en premier
  const sorted = [...data].sort((a, b) =>
    a.user_id === user?.user_id ? -1 : b.user_id === user?.user_id ? 1 : 0
  );

  const deadline = getPronosDeadline(selected.code);
  const deadlinePassed = deadline !== null && new Date() > deadline;

  // Colonne "Joueur" fixe quand le tableau défile horizontalement (mobile)
  const stickyCol = "sticky left-0 z-10 px-3 sm:px-5 max-w-32 sm:max-w-none shadow-[1px_0_0_var(--color-gray-200)] sm:shadow-none";
  const missing = members.filter((m) => !data.some((p) => p.user_id === m.user_id));

  // Classement réel correspondant à l'onglet affiché
  const isTop5 = mode === "top5h" || mode === "top5f";
  const realGender = real?.season === selected.code
    ? (mode === "top5h" || mode === "globesh" ? real.men : real.women)
    : undefined;
  const general = realTop10(realGender, "general");
  // Une ligne de référence : les 5 premiers du général, ou le leader de chaque globe
  const reference = isTop5
    ? RANK_STYLES.map((_, i) => general[i])
    : GLOBE_COLS.map(({ discipline }) => realTop10(realGender, discipline)[0]);
  const hasReal = reference.some(Boolean);
  const isPastSeason = selected.code !== defaultSeason.code;

  function hitFor(ibuId: string, col: number): Hit {
    if (!ibuId) return null;
    if (reference[col] === ibuId) return "exact";
    return isTop5 && general.includes(ibuId) ? "top10" : null;
  }

  if (loading) return (
    <div className="flex justify-center items-center min-h-[60vh] text-gray-400">Chargement...</div>
  );

  return (
    <SeasonGuard>
    <main className="max-w-7xl mx-auto px-4 py-8">
      {/* Titre + sélecteur Saison / Courses */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h1 className="text-2xl font-bold text-gray-900">🏔️ Les Pronos du Ski Club</h1>
            {/* Violet = couleur du Coin Ski Club dans le bandeau */}
            {currentLeague && (
              <span className="max-w-full truncate px-3 py-1 rounded-full border border-violet-200 bg-violet-100 text-violet-800 text-base font-semibold">
                {currentLeague.name}
              </span>
            )}
          </div>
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
          <p className="mb-4 px-4 py-2.5 rounded-xl border border-blue-200 bg-blue-50 text-sm text-blue-900">
            🔒 Les pronos des membres d&apos;une course deviennent visibles dès son départ.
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
                    athMap={athMap}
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

      {/* Avant la deadline, on ne reçoit que ses propres pronos : pas de décompte */}
      {currentLeague && deadlinePassed && members.length > 0 && (
        <div className="mb-4 sm:max-w-xs">
          <Participation nbPicks={data.length} nbMembers={members.length} />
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
        <>
        {hasReal && (
          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-gray-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-green-600" />
              {isTop5 ? "Bonne place" : isPastSeason ? "Vainqueur du globe" : "Leader de la discipline"}
            </span>
            {isTop5 && (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-sky-600" />
                Dans le top 10, à une autre place
              </span>
            )}
            {!isPastSeason && <span className="text-gray-500">Provisoire jusqu&apos;à la fin de la saison</span>}
          </div>
        )}
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-violet-100 border-b border-violet-200">
                  <th className={`${stickyCol} bg-violet-100 text-left py-3 font-semibold text-violet-900`}>{isTop5 ? "Place" : "Discipline"}</th>

                  {(mode === "top5h" || mode === "top5f") && RANK_STYLES.map(({ bg, text, label: rl }) => (
                    <th key={rl} className="px-4 py-3 text-left">
                      <span className={`inline-flex items-center justify-center w-8 h-8 rounded-full ${bg} ${text} text-xs font-bold`}>
                        {rl}
                      </span>
                    </th>
                  ))}

                  {(mode === "globesh" || mode === "globesf") && GLOBE_COLS.map(({ icon, label: gl }) => (
                    <th key={gl} className="px-4 py-3 text-left font-semibold text-violet-900">
                      <span className="mr-1">{icon}</span>{gl}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {hasReal && (
                  <tr className="bg-amber-100 border-b-2 border-amber-300">
                    <td className={`${stickyCol} bg-amber-100 py-3 font-bold text-amber-900`}>
                      📊 {isTop5 ? "Classement" : isPastSeason ? "Vainqueur" : "Leader"} {isTop5 && isPastSeason ? "final" : isPastSeason ? "" : "actuel"}
                    </td>
                    {reference.map((id, i) => (
                      <td key={i} className="px-2 py-3"><AthleteCell ibuId={id} map={athMap} /></td>
                    ))}
                  </tr>
                )}
                {sorted.map((p) => {
                  const isMe = p.user_id === user?.user_id;
                  const cells =
                    mode === "top5h"   ? [p.top5_h.p1, p.top5_h.p2, p.top5_h.p3, p.top5_h.p4, p.top5_h.p5] :
                    mode === "top5f"   ? [p.top5_f.p1, p.top5_f.p2, p.top5_f.p3, p.top5_f.p4, p.top5_f.p5] :
                    mode === "globesh" ? [p.globes.sprint_h, p.globes.pursuit_h, p.globes.individual_h, p.globes.mass_start_h] :
                                        [p.globes.sprint_f, p.globes.pursuit_f, p.globes.individual_f, p.globes.mass_start_f];

                  return (
                    <tr key={p.user_id} className={`group ${isMe ? "bg-blue-50" : "hover:bg-gray-50"}`}>
                      <td className={`${stickyCol} ${isMe ? "bg-blue-50" : "bg-white group-hover:bg-gray-50"} py-2 font-medium text-gray-800`}>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="truncate">{p.username}</span>
                          {isMe && (
                            <span className="px-1.5 py-0.5 rounded text-xs bg-blue-600 text-white font-semibold">
                              Moi
                            </span>
                          )}
                        </div>
                      </td>
                      {cells.map((id, i) => (
                        <td key={i} className="px-2 py-2 text-gray-700">
                          {/* Fiche du biathlète ; avant la deadline, Focus Biathlète est verrouillé */}
                          {id && deadlinePassed ? (
                            <Link href={`/ligue/biathlete?id=${encodeURIComponent(id)}`} title="Voir qui l'a choisi" className="inline-block rounded-lg hover:bg-violet-100 transition-colors">
                              <AthleteCell ibuId={id} map={athMap} hit={hitFor(id, i)} realRank={isTop5 ? general.indexOf(id) + 1 : 1} />
                            </Link>
                          ) : (
                            <AthleteCell ibuId={id} map={athMap} hit={hitFor(id, i)} realRank={isTop5 ? general.indexOf(id) + 1 : 1} />
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {/* Avant la deadline, les pronos des autres sont masqués : on ne sait pas qui manque */}
          {currentLeague && deadlinePassed && missing.length > 0 && (
            <p className="px-4 sm:px-5 py-3 border-t border-gray-200 bg-gray-50 text-sm text-gray-500">
              💤 Sans pronos : {missing.map((m) => m.username).join(", ")}
            </p>
          )}
        </div>
        </>
      )}
      </>
      )}
    </main>
    </SeasonGuard>
  );
}
