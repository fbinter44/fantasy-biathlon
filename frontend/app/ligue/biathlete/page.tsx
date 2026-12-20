"use client";

import { useState, useEffect, useMemo, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import {
  pronostics, athletes, leagues, standings,
  PronosticsResponse, AthleteResponse, StandingsResponse,
} from "@/lib/api";
import { useSeason } from "@/context/SeasonContext";
import { getPronosDeadline } from "@/lib/season";
import {
  groupByAthlete, pointsByPlayer, realRanking, top5Points, ordinal,
  AthletePicks, GlobeKey, Player, GLOBE_POINTS,
} from "@/lib/seasonPicks";
import BackLink from "@/components/BackLink";
import Flag from "@/components/Flag";

const PAGE = "/ligue/biathlete";

const RANK_STYLES = [
  "bg-yellow-400 text-yellow-900",
  "bg-gray-300 text-gray-700",
  "bg-amber-600 text-amber-50",
  "bg-gray-100 text-gray-600",
  "bg-gray-100 text-gray-600",
];

const GLOBES: { key: GlobeKey; label: string; icon: string }[] = [
  { key: "sprint",     label: "Sprint",     icon: "⚡" },
  { key: "pursuit",    label: "Poursuite",  icon: "🎿" },
  { key: "individual", label: "Individuel", icon: "🎯" },
  { key: "mass_start", label: "Mass Start", icon: "🏁" },
];

type Filter = "all" | "M" | "W" | "solo";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all",  label: "Tous" },
  { key: "M",    label: "🧔 Hommes" },
  { key: "W",    label: "👩 Femmes" },
  { key: "solo", label: "🦄 Paris solo" },
];

/** Un biathlète choisi dans le club : ses infos + qui l'a pris. */
type Entry = AthletePicks & { athlete: AthleteResponse };

const fullName = (a: AthleteResponse) => `${a.family_name} ${a.given_name}`;
/** Minuscules sans accents, pour une recherche tolérante. */
const normalize = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const ficheHref = (ibuId: string) => `${PAGE}?id=${encodeURIComponent(ibuId)}`;

// ── Vue d'ensemble ────────────────────────────────────────

const TILE = "rounded-xl border px-4 py-3 text-left";

function StatTile({ icon, value, label, className }: { icon: string; value: number; label: string; className: string }) {
  return (
    <div className={`${TILE} ${className}`}>
      <p className="flex items-baseline gap-2">
        <span aria-hidden>{icon}</span>
        <span className="text-2xl font-bold leading-none tabular-nums">{value}</span>
      </p>
      <p className="mt-1.5 text-sm">{label}</p>
    </div>
  );
}

function Summary({ entries, nbPlayers, onSolo }: { entries: Entry[]; nbPlayers: number; onSolo: () => void }) {
  const men = entries.filter((e) => e.athlete.gender === "M").length;
  const women = entries.filter((e) => e.athlete.gender === "W").length;
  const solo = entries.filter((e) => e.players.length === 1).length;
  const favorite = entries[0]; // liste déjà triée du plus au moins choisi
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
      <StatTile icon="🧔" value={men} label={men > 1 ? "hommes différents" : "homme"} className="bg-blue-50 border-blue-200 text-blue-900" />
      <StatTile icon="👩" value={women} label={women > 1 ? "femmes différentes" : "femme"} className="bg-violet-50 border-violet-200 text-violet-900" />
      <Link href={ficheHref(favorite.ibu_id)} className={`${TILE} min-w-0 bg-amber-50 border-amber-200 text-amber-900 hover:bg-amber-100 transition-colors`}>
        <p className="text-sm">⭐ Le chouchou</p>
        <p className="mt-1 font-bold truncate">{fullName(favorite.athlete)}</p>
        <p className="text-xs opacity-80">
          {favorite.players.length}/{nbPlayers} joueurs · {favorite.nbSelections} sélection{favorite.nbSelections > 1 ? "s" : ""}
        </p>
      </Link>
      <button onClick={onSolo} disabled={solo === 0} className={`${TILE} bg-emerald-50 border-emerald-200 text-emerald-900 enabled:hover:bg-emerald-100 transition-colors`}>
        <span className="flex items-baseline gap-2">
          <span aria-hidden>🦄</span>
          <span className="text-2xl font-bold leading-none tabular-nums">{solo}</span>
        </span>
        <span className="block mt-1.5 text-sm">{solo > 1 ? "paris solo" : "pari solo"}</span>
        <span className="block text-xs opacity-80">Choisi par un seul joueur</span>
      </button>
    </div>
  );
}

function AthleteCard({ entry, nbPlayers, realRank }: {
  entry: Entry; nbPlayers: number; realRank: number | null;
}) {
  const { athlete, players } = entry;
  return (
    <Link
      href={ficheHref(entry.ibu_id)}
      className="block bg-white rounded-xl border border-gray-200 shadow-sm px-4 py-3 hover:border-violet-300 hover:bg-violet-50/50 transition-colors"
    >
      <span className="flex items-start gap-2.5">
        <Flag nation={athlete.nation} className="mt-0.5 shrink-0" />
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block font-semibold text-gray-900 truncate">{athlete.family_name}</span>
          <span className="block text-xs text-gray-500 truncate">{athlete.given_name}</span>
        </span>
        {realRank && (
          <span title="Place actuelle au général" className="text-sm font-bold text-gray-500">{ordinal(realRank)}</span>
        )}
      </span>
      <span className="flex items-center gap-2 mt-2.5">
        <span className="flex-1 h-1.5 rounded-full bg-gray-200 overflow-hidden">
          <span className="block h-full rounded-full bg-violet-500" style={{ width: `${(players.length / nbPlayers) * 100}%` }} />
        </span>
        <span className="text-xs text-gray-600 tabular-nums">{players.length}/{nbPlayers} joueurs</span>
      </span>
    </Link>
  );
}

/** Recherche qui filtre la grille au fil de la frappe. */
function SearchField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="relative flex-1 min-w-36 sm:flex-none sm:w-64">
      <svg aria-hidden className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z" />
      </svg>
      {/* text-base sur mobile : en dessous de 16px, iOS zoome sur le champ */}
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Recherche"
        aria-label="Chercher un biathlète"
        className="w-full pl-10 pr-9 py-1.5 rounded-full border border-gray-200 bg-white text-base sm:text-sm text-gray-900 placeholder:text-gray-400 hover:border-violet-300 focus:outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-200 transition-colors"
      />
      {value && (
        <button onClick={() => onChange("")} aria-label="Effacer la recherche" className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full text-xs text-gray-500 hover:bg-gray-100">
          ✕
        </button>
      )}
    </div>
  );
}

// ── Fiche d'un biathlète ──────────────────────────────────

/** Pseudos de ceux qui ont fait ce choix, moi en premier et en bleu. */
function Players({ players, myUserId }: { players: Player[]; myUserId?: string }) {
  const sorted = [...players].sort((a, b) =>
    a.user_id === myUserId ? -1 : b.user_id === myUserId ? 1 : a.username.localeCompare(b.username)
  );
  return (
    <span className="flex flex-wrap gap-1.5 min-w-0 flex-1">
      {sorted.map((p) => (
        <span
          key={p.user_id}
          className={`max-w-full truncate px-2.5 py-0.5 rounded-full text-sm ${
            p.user_id === myUserId ? "bg-blue-600 text-white font-medium" : "bg-gray-100 text-gray-700"
          }`}
        >
          {p.username}
        </span>
      ))}
    </span>
  );
}

function Points({ points, exact }: { points: number; exact: boolean }) {
  return (
    <span className={`shrink-0 text-sm font-bold tabular-nums ${exact ? "text-green-600" : points > 0 ? "text-sky-600" : "text-gray-400"}`}>
      {points > 0 ? `+${points} pts` : "0 pt"}
    </span>
  );
}

const CARD = "bg-white rounded-2xl border border-gray-200 shadow-sm p-5";

function Fiche({ entry, nbPlayers, myUserId, real, isPastSeason }: {
  entry: Entry; nbPlayers: number; myUserId?: string; real: StandingsResponse | undefined; isPastSeason: boolean;
}) {
  const { athlete } = entry;
  const general = realRanking(real, "general");
  const hasReal = !!real && general.length > 0;
  const realRank = general.indexOf(entry.ibu_id) + 1 || null;
  const ledGlobes = GLOBES.filter(({ key }) => realRanking(real, key)[0] === entry.ibu_id);
  const top5 = entry.top5.map((players, i) => ({ rank: i + 1, players })).filter((r) => r.players.length > 0);
  const globes = GLOBES.filter(({ key }) => entry.globes[key].length > 0);
  const totals = hasReal ? pointsByPlayer(entry, real) : [];

  return (
    <div className="space-y-4">
      {/* Identité + place réelle */}
      <div className={`${CARD} flex flex-wrap items-center justify-between gap-4`}>
        <div className="min-w-0">
          <h2 className="flex items-center gap-3 text-2xl font-bold text-gray-900">
            <Flag nation={athlete.nation} className="shrink-0" />
            <span>{athlete.family_name} <span className="font-normal text-gray-500">{athlete.given_name}</span></span>
          </h2>
          {hasReal && (
            <div className="flex flex-wrap gap-2 mt-3">
              <span className={`px-3 py-1 rounded-full text-sm font-medium ${realRank && realRank <= 10 ? "bg-sky-100 text-sky-800" : "bg-gray-100 text-gray-600"}`}>
                📊 {realRank ? `${ordinal(realRank)} du général` : "Hors du top 20 du général"}
              </span>
              {ledGlobes.map(({ key, label, icon }) => (
                <span key={key} className="px-3 py-1 rounded-full text-sm font-medium bg-green-100 text-green-800">
                  {icon} {isPastSeason ? "Globe" : "1er en"} {label}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="sm:text-right">
          <p className="text-3xl font-bold text-violet-700 tabular-nums">
            {entry.players.length}<span className="text-xl text-violet-700/60">/{nbPlayers}</span>
          </p>
          <p className="text-sm text-gray-500">{entry.players.length > 1 ? "joueurs l'ont choisi" : "joueur l'a choisi"}</p>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <div className="space-y-4">
          {top5.length > 0 && (
            <div className={CARD}>
              <h3 className="font-semibold text-gray-800 mb-3">🏆 Dans le top 5 général</h3>
              <ul className="divide-y divide-gray-100">
                {top5.map(({ rank, players }) => (
                  <li key={rank} className="flex items-center gap-3 py-2.5">
                    <span className={`w-9 h-9 shrink-0 rounded-full text-xs font-bold flex items-center justify-center ${RANK_STYLES[rank - 1]}`}>
                      {ordinal(rank)}
                    </span>
                    <Players players={players} myUserId={myUserId} />
                    {hasReal && <Points points={top5Points(rank, realRank)} exact={rank === realRank} />}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {globes.length > 0 && (
            <div className={CARD}>
              <h3 className="font-semibold text-gray-800 mb-3">🌍 Vainqueur d&apos;un petit globe</h3>
              <ul className="divide-y divide-gray-100">
                {globes.map(({ key, label, icon }) => {
                  const leader = realRanking(real, key)[0];
                  const found = leader === entry.ibu_id;
                  return (
                    <li key={key} className="flex items-center gap-3 py-2.5">
                      <span className="w-24 shrink-0 text-sm font-medium text-gray-700">{icon} {label}</span>
                      <Players players={entry.globes[key]} myUserId={myUserId} />
                      {leader && <Points points={found ? GLOBE_POINTS : 0} exact={found} />}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>

        {totals.length > 0 && (
          <div className={CARD}>
            <h3 className="font-semibold text-gray-800">💰 Ce qu&apos;il rapporte</h3>
            <p className="text-xs text-gray-500 mt-0.5 mb-3">
              Pronos saison uniquement{isPastSeason ? "" : ", points provisoires jusqu'à la fin de la saison"}
            </p>
            <ul className="divide-y divide-gray-100">
              {totals.map((p) => {
                const isMe = p.user_id === myUserId;
                return (
                  <li key={p.user_id} className={`flex items-center justify-between gap-3 px-2 py-2 text-sm ${isMe ? "bg-blue-50 rounded-lg" : ""}`}>
                    <span className={`truncate ${isMe ? "font-semibold text-gray-900" : "text-gray-700"}`}>
                      {p.username}
                      {isMe && <span className="ml-1.5 px-1.5 py-0.5 rounded text-xs bg-blue-600 text-white font-semibold">Moi</span>}
                    </span>
                    <span className={`shrink-0 font-bold tabular-nums ${p.points > 0 ? "text-gray-900" : "text-gray-400"}`}>
                      {p.points > 0 ? `${p.points} pts` : "0 pt"}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────

// Wrapper Suspense (requis pour useSearchParams en App Router)
export default function BiathletePage() {
  return (
    <Suspense fallback={<div className="flex justify-center items-center min-h-[60vh] text-gray-400">Chargement...</div>}>
      <BiathleteContent />
    </Suspense>
  );
}

function BiathleteContent() {
  const { user, loading: authLoading, currentLeague } = useAuth();
  const { selected, defaultSeason } = useSeason();
  const router = useRouter();
  // Biathlète affiché porté par l'URL : le bouton retour du navigateur ramène
  // à la grille, et Pronos du club peut pointer sur une fiche.
  const selectedId = useSearchParams().get("id") ?? "";

  const [athMap, setAthMap] = useState<Map<string, AthleteResponse>>(new Map());
  const [data, setData] = useState<PronosticsResponse[]>([]);
  const [real, setReal] = useState<{ season: string; men: StandingsResponse; women: StandingsResponse } | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.push("/login"); return; }

    async function load() {
      try {
        const [all, ath, league] = await Promise.all([
          pronostics.all(user!.token, selected.code),
          athletes.list(undefined, selected.code),
          currentLeague ? leagues.get(currentLeague.league_id, user!.token) : null,
        ]);
        const memberIds = league && new Set(league.members.map((m) => m.user_id));
        setAthMap(new Map(ath.map((a) => [a.ibu_id, a])));
        setData(memberIds ? all.filter((p) => memberIds.has(p.user_id)) : all);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [user, authLoading, currentLeague, router, selected.code]);

  // À part : si l'IBU ne répond pas, la page s'affiche sans places ni points
  useEffect(() => {
    let cancelled = false;
    Promise.all([standings.get("Men", selected.code), standings.get("Women", selected.code)])
      .then(([men, women]) => { if (!cancelled) setReal({ season: selected.code, men, women }); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [selected.code]);

  const entries = useMemo<Entry[]>(
    () => groupByAthlete(data).flatMap((picks) => {
      const athlete = athMap.get(picks.ibu_id);
      return athlete ? [{ ...picks, athlete }] : [];
    }),
    [data, athMap]
  );

  const deadline = getPronosDeadline(selected.code);
  const deadlinePassed = deadline !== null && new Date() > deadline;

  if (loading) return (
    <div className="flex justify-center items-center min-h-[60vh] text-gray-400">Chargement...</div>
  );

  const realFor = (a: AthleteResponse) =>
    real?.season === selected.code ? (a.gender === "M" ? real.men : real.women) : undefined;
  const search = normalize(query.trim());
  const visible = entries.filter((e) =>
    (filter === "all" ? true
      : filter === "solo" ? e.players.length === 1
      : e.athlete.gender === filter)
    && (normalize(fullName(e.athlete)).includes(search)
      || normalize(`${e.athlete.given_name} ${e.athlete.family_name}`).includes(search))
  );
  // Id inconnu (autre club, autre saison…) → on reste sur la grille
  const current = entries.find((e) => e.ibu_id === selectedId);

  return (
    <main className="max-w-7xl mx-auto px-4 py-8">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-4">
        <h1 className="text-2xl font-bold text-gray-900">🔎 Focus Biathlète</h1>
        {currentLeague && (
          <span className="max-w-full truncate px-3 py-1 rounded-full border border-violet-200 bg-violet-100 text-violet-800 text-base font-semibold">
            {currentLeague.name}
          </span>
        )}
      </div>

      {currentLeague && !deadlinePassed ? (
        <div className="p-4 bg-amber-50 border-l-4 border-amber-400 rounded-xl text-amber-800 text-sm">
          <b>🔒</b> Cette vue se base sur les pronos de la ligue, masqués jusqu&apos;à la deadline de la saison.
        </div>
      ) : entries.length === 0 ? (
        <div className="text-center py-16 text-gray-400">
          <p className="text-4xl mb-3">📭</p>
          <p className="text-sm">Aucun prono saison enregistré pour l&apos;instant.</p>
        </div>
      ) : (
        <>
          {!current && (
            <>
              <p className="mb-4 px-4 py-2.5 rounded-xl border border-blue-200 bg-blue-50 text-sm text-blue-900">
                💡 Qui a misé sur qui ? Les stats des biathlètes choisis dans les <strong>pronos saison</strong> du club. Les pronos course ne sont pas comptés.
              </p>
              <Summary entries={entries} nbPlayers={data.length} onSolo={() => setFilter("solo")} />
            </>
          )}

          <div className="flex flex-wrap items-center gap-2 mb-4">
            {current ? (
              <BackLink href={PAGE} label="Tous les biathlètes" />
            ) : (
              // "contents" : filtres et recherche passent à la ligne ensemble (mobile)
              <div className="contents">
                {FILTERS.map(({ key, label }) => (
                  <button
                    key={key}
                    onClick={() => setFilter(key)}
                    aria-pressed={filter === key}
                    className={`px-3.5 py-1.5 rounded-full text-sm font-medium border transition-colors ${
                      filter === key
                        ? "bg-violet-100 text-violet-800 border-violet-300"
                        : "bg-white text-gray-600 border-gray-200 hover:border-violet-300 hover:text-violet-800"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            {!current && <SearchField value={query} onChange={setQuery} />}
          </div>

          {current ? (
            <Fiche
              entry={current}
              nbPlayers={data.length}
              myUserId={user?.user_id}
              real={realFor(current.athlete)}
              isPastSeason={selected.code !== defaultSeason.code}
            />
          ) : visible.length === 0 ? (
            <p className="py-12 text-center text-sm text-gray-400">
              {search ? "Aucun biathlète à ce nom dans les pronos du club." : "Aucun biathlète dans cette catégorie."}
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {visible.map((e) => (
                <AthleteCard
                  key={e.ibu_id}
                  entry={e}
                  nbPlayers={data.length}
                  realRank={realRanking(realFor(e.athlete), "general").indexOf(e.ibu_id) + 1 || null}
                />
              ))}
            </div>
          )}
        </>
      )}
    </main>
  );
}
