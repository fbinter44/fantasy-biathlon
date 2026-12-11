"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import { classement, leagues, score, PlayerPoints, RaceScoreDetail } from "@/lib/api";
import type { VenueEvolution } from "@/lib/api";
import { buildChartData } from "@/lib/utils";
import type { ChartRow } from "@/lib/utils";
import { useSeason } from "@/context/SeasonContext";
import SeasonGuard from "@/components/SeasonGuard";
import ScoreExplainer from "@/components/ScoreExplainer";
import DataStatusBanner from "@/components/DataStatusBanner";
import { SCORE_HINTS } from "@/lib/scoreHints";
import {
  BarChart, Bar, XAxis, YAxis, Tooltip,
  ResponsiveContainer, LabelList,
  LineChart, Line, CartesianGrid,
  type TooltipContentProps,
} from "recharts";

// ─── Types ───────────────────────────────────────────────────────────────────

type View = "classement" | "evolution";
type ChartMetric = "total" | "gender" | "globes" | "races";

// ─── Constantes ──────────────────────────────────────────────────────────────

const MEDALS = ["🥇", "🥈", "🥉"];
const COLORS = ["#3b82f6","#ec4899","#10b981","#f59e0b","#8b5cf6","#ef4444","#06b6d4","#84cc16"];

const CHART_METRICS: { key: ChartMetric; label: string; icon: string; caption: string }[] = [
  { key: "total",  label: "Répartition des points", icon: "📊",
    caption: "📸 Projection (points saison, d'après le classement général IBU actuel) + ✅ points courses acquis" },
  { key: "gender", label: "Hommes vs Femmes",        icon: "👥",
    caption: "📸 Projection — d'après le classement général IBU actuel, évolue après chaque course" },
  { key: "globes", label: "Globes de cristal",       icon: "🌍",
    caption: "📸 Projection — d'après les leaders actuels de chaque discipline, évolue après chaque course" },
  { key: "races",  label: "Courses",                 icon: "🎯",
    caption: "✅ Points acquis définitivement" },
];

// Couleurs "projection" vs "acquis", reprises dans le graphe Répartition
const PROJECTION_COLOR = "#6366f1";
const ACQUIS_COLOR = "#f59e0b";

// En-têtes du tableau complet — infobulle au survol pour les colonnes de points
const TABLE_COLUMNS: { label: string; hint?: string; icon?: string }[] = [
  { label: "#" },
  { label: "Joueur" },
  { label: "Total",   ...SCORE_HINTS.total },
  { label: "Hommes",  ...SCORE_HINTS.men },
  { label: "Femmes",  ...SCORE_HINTS.women },
  { label: "Globes",  ...SCORE_HINTS.globes },
  { label: "Courses", ...SCORE_HINTS.races },
];

// ─── Tooltip personnalisé (évolution) ────────────────────────────────────────

interface EvoPayloadEntry { name?: string; value?: number; color?: string; }
interface EvoTooltipProps {
  active?: boolean;
  payload?: EvoPayloadEntry[];
  label?: string;
  fullEvolution: VenueEvolution[];
}

function EvoTooltip({ active, payload, label, fullEvolution }: EvoTooltipProps) {
  if (!active || !payload?.length || !label) return null;

  const venueIdx = fullEvolution.findIndex((v) => v.name === label);
  if (venueIdx < 0) return null;
  const venue = fullEvolution[venueIdx];
  const prevVenue = venueIdx > 0 ? fullEvolution[venueIdx - 1] : null;

  const sorted = [...payload].sort((a, b) => (b.value ?? 0) - (a.value ?? 0));

  return (
    <div className="bg-white border border-gray-200 rounded-xl shadow-lg p-4 min-w-[220px] text-sm">
      <p className="font-semibold text-gray-800 mb-3">{label}</p>
      {sorted.map((entry) => {
        const username = entry.name ?? "";
        const player = venue.players.find((p) => p.username === username);
        const prevPlayer = prevVenue?.players.find((p) => p.username === username);
        if (!player) return null;

        const delta = prevPlayer != null ? player.total_points - prevPlayer.total_points : null;
        const parts: string[] = [];
        if (prevPlayer != null) {
          const dH = player.men_points - prevPlayer.men_points;
          const dF = player.women_points - prevPlayer.women_points;
          const dG = player.globe_points - prevPlayer.globe_points;
          const dR = player.race_points - prevPlayer.race_points;
          if (dH !== 0) parts.push(`H ${dH > 0 ? "+" : ""}${dH}`);
          if (dF !== 0) parts.push(`F ${dF > 0 ? "+" : ""}${dF}`);
          if (dG !== 0) parts.push(`Globes ${dG > 0 ? "+" : ""}${dG}`);
          if (dR !== 0) parts.push(`Courses ${dR > 0 ? "+" : ""}${dR}`);
        }

        return (
          <div key={username} className="mb-2.5">
            <div className="flex items-center gap-2">
              <span className="inline-block w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: entry.color }} />
              <span className="font-medium text-gray-800 truncate">{username}</span>
              <span className="ml-auto font-bold text-blue-700 shrink-0">{player.total_points} pts</span>
            </div>
            {delta != null && (
              <p className="ml-4 mt-0.5 text-xs text-gray-500">
                {delta > 0 ? `+${delta}` : delta < 0 ? `${delta}` : "stable"} ce week-end
                {parts.length > 0 && (
                  <span className="text-gray-400 ml-1">({parts.join(" · ")})</span>
                )}
              </p>
            )}
          </div>
        );
      })}
      <p className="text-xs text-gray-400 border-t border-gray-100 pt-2 mt-1">
        Cliquez sur la légende pour voir le détail 🔍
      </p>
    </div>
  );
}

// ─── Graphe "Courses" : infobulle + détail des bons pronos au clic ───────────

// Seuls les champs lus sont typés : la ligne survolée est dans payload[0].payload
function RacesTooltip({ active, payload }: { active?: boolean; payload?: ReadonlyArray<{ payload?: unknown }> }) {
  const player = payload?.[0]?.payload as PlayerPoints | undefined;
  if (!active || !player) return null;
  return (
    <div className="bg-white border border-gray-200 rounded-xl shadow-lg px-4 py-3 text-sm">
      <p className="font-semibold text-gray-800">{player.username}</p>
      <p className="text-amber-600 font-medium">{player.race_points} pts courses</p>
      <p className="text-xs text-gray-400 mt-1">🔍 Clique pour voir ses bons pronos</p>
    </div>
  );
}

const GENDER_LABEL: Record<string, string> = { Men: "H", Women: "F" };

function RaceWinsModal({
  player, token, season, onClose,
}: { player: PlayerPoints; token: string; season: string; onClose: () => void }) {
  const [races, setRaces] = useState<RaceScoreDetail[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    score.get(player.user_id, token, season)
      .then((b) => setRaces(b.races.filter((r) => r.correct)))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Erreur de chargement"));
  }, [player.user_id, token, season]);

  return (
    <div className="fixed inset-0 bg-black/30 z-40 flex items-center justify-center px-4" onClick={onClose}>
      <div
        className="bg-white rounded-2xl shadow-xl max-w-md w-full max-h-[70vh] overflow-y-auto p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-semibold text-gray-900">🎯 Bons pronos course — {player.username}</h3>
          <button onClick={onClose} className="p-1 text-gray-400 hover:text-gray-600" aria-label="Fermer">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {error ? (
          <p className="text-sm text-red-600">{error}</p>
        ) : races === null ? (
          <div className="space-y-2">
            {[...Array(3)].map((_, i) => <div key={i} className="h-10 bg-gray-100 rounded-lg animate-pulse" />)}
          </div>
        ) : races.length === 0 ? (
          <p className="text-sm text-gray-400">Aucun bon prono course pour l&apos;instant.</p>
        ) : (
          <ul className="space-y-1.5">
            {races.map((r) => (
              <li key={r.race_id} className="flex items-center gap-3 px-3 py-2 bg-green-50/60 rounded-lg text-sm">
                <span className="min-w-0">
                  <span className="block text-green-700 font-medium truncate">{r.winner_name} ✅</span>
                  <span className="block text-xs text-gray-400">
                    {r.location} · {r.discipline_display} {GENDER_LABEL[r.gender] ?? r.gender} ·{" "}
                    {new Date(r.date).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}
                  </span>
                </span>
                <span className="ml-auto shrink-0 text-xs font-semibold text-blue-700">+{r.points} pts</span>
              </li>
            ))}
          </ul>
        )}

        <Link
          href={`/ligue/classement/detail?userId=${player.user_id}`}
          className="block mt-4 text-sm text-blue-600 hover:text-blue-800 font-medium"
        >
          Voir le détail complet de ses points →
        </Link>
      </div>
    </div>
  );
}

// ─── Composants ──────────────────────────────────────────────────────────────

function PodiumCard({ player }: { player: PlayerPoints }) {
  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4 text-center shadow-sm">
      <div className="text-3xl mb-1">{MEDALS[player.rank! - 1]}</div>
      <div className="font-bold text-gray-900">{player.username}</div>
      <div className="text-2xl font-bold text-blue-600 mt-1">{player.total_points} pts</div>
      <div className="text-xs text-gray-400 mt-1">
        H: {player.men_points} | F: {player.women_points} | Globes: {player.globe_points} | Courses: {player.race_points}
      </div>
    </div>
  );
}

// ─── Largeur de viewport (force Recharts à se re-mesurer) ─────────────────────
//
// ResponsiveContainer mesure sa largeur une seule fois au montage via
// ResizeObserver — si le layout n'est pas encore stabilisé à ce moment (ex.
// chargement async des données au-dessus, rotation d'écran), le graphe reste
// figé à une largeur obsolète. On force un vrai remount à chaque changement de
// largeur d'écran via `key`, plutôt que de compter sur le ResizeObserver seul.

function useViewportWidth(): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const update = () => setWidth(window.innerWidth);
    update();
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
    };
  }, []);
  return width;
}

// ─── Page principale ──────────────────────────────────────────────────────────

export default function ClassementSkiClubPage() {
  const { user, loading: authLoading, currentLeague } = useAuth();
  const viewportWidth = useViewportWidth();
  const { selected } = useSeason();
  const router = useRouter();

  const [view, setView] = useState<View>("classement");
  const [chartMetric, setChartMetric] = useState<ChartMetric>("total");
  const [raceWinsPlayer, setRaceWinsPlayer] = useState<PlayerPoints | null>(null);

  // Données classement
  const [rankData, setRankData] = useState<PlayerPoints[]>([]);
  const [rankLoading, setRankLoading] = useState(true);

  // Données évolution (chargées à la demande)
  const [chartData, setChartData] = useState<ChartRow[]>([]);
  const [players, setPlayers] = useState<string[]>([]);
  const [myUsername, setMyUsername] = useState("");
  const [fullEvolution, setFullEvolution] = useState<VenueEvolution[]>([]);
  const [usernameToUserId, setUsernameToUserId] = useState<Map<string, string>>(new Map());
  const [evoLoading, setEvoLoading] = useState(false);
  const [evoLoaded, setEvoLoaded] = useState(false);

  // Chargement du classement
  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.push("/login"); return; }
    async function load() {
      try {
        const result = currentLeague
          ? await classement.league(currentLeague.league_id, user!.token, selected.code)
          : await classement.global(selected.code);
        setRankData(result);
      } finally {
        setRankLoading(false);
      }
    }
    load();
  }, [user, authLoading, currentLeague, router, selected.code]);

  // Réinitialiser l'évolution quand la saison change
  useEffect(() => {
    setEvoLoaded(false);
  }, [selected.code]);

  // Chargement de l'évolution (uniquement quand l'onglet est ouvert)
  useEffect(() => {
    if (view !== "evolution" || evoLoaded || !user) return;
    setEvoLoading(true);
    async function load() {
      try {
        const [evo, league] = await Promise.all([
          classement.evolution(selected.code),
          currentLeague ? leagues.get(currentLeague.league_id, user!.token) : Promise.resolve(null),
        ]);
        const ids = league ? new Set(league.members.map((m) => m.user_id)) : null;
        setMyUsername(
          evo[0]?.players.find((p) => p.user_id === user!.user_id)?.username ?? user!.username
        );
        const { chartData: cd, players: pl, usernameToUserId: u2id } = buildChartData(evo, ids);
        setChartData(cd);
        setPlayers(pl);
        setFullEvolution(evo);
        setUsernameToUserId(u2id);
        setEvoLoaded(true);
      } finally {
        setEvoLoading(false);
      }
    }
    load();
  }, [view, evoLoaded, user, currentLeague, selected.code]);

  // Graphe Répartition : part "acquis" (courses, à la base) vs "projection" (points
  // saison, au-dessus). Le total s'affiche sur le segment du haut : la projection,
  // ou les points acquis si la projection est à 0. Décidé ici, ligne par ligne :
  // Recharts saute les segments vides, l'index d'une étiquette n'est pas fiable.
  const chartRows = rankData.map((p) => {
    const projection = p.men_points + p.women_points + p.globe_points;
    return {
      ...p,
      projection_points: projection,
      label_on_projection: projection > 0 ? p.total_points : null,
      label_on_acquis: projection === 0 && p.race_points > 0 ? p.total_points : null,
    };
  });

  const venues = chartData.map((r) => r.venue as string);
  const pivot = players.map((username) => {
    const row: Record<string, string | number> = { Joueur: username };
    chartData.forEach((r) => { row[r.venue as string] = r[username] ?? 0; });
    return row;
  }).sort((a, b) => {
    const last = venues[venues.length - 1];
    return (b[last] as number) - (a[last] as number);
  });

  if (rankLoading) return (
    <div className="flex justify-center items-center min-h-[60vh] text-gray-400">Chargement...</div>
  );

  return (
    <SeasonGuard>
    <main className="max-w-7xl mx-auto px-4 py-8">
      {/* Titre + toggle */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
        <h1 className="text-2xl font-bold text-gray-900">🏆 Classement du Ski Club</h1>
        <div className="flex bg-gray-100 p-1 rounded-xl gap-1">
          <button
            onClick={() => setView("classement")}
            className={`px-5 py-2 rounded-lg text-sm font-medium transition-colors ${
              view === "classement"
                ? "bg-white shadow text-blue-600"
                : "text-gray-500 hover:text-gray-700"
            }`}
          >
            🏆 Résultats
          </button>
          <button
            onClick={() => setView("evolution")}
            className={`px-5 py-2 rounded-lg text-sm font-medium transition-colors ${
              view === "evolution"
                ? "bg-white shadow text-blue-600"
                : "text-gray-500 hover:text-gray-700"
            }`}
          >
            📉 Évolution
          </button>
        </div>
      </div>

      {/* ── Vue Classement ── */}
      {view === "classement" && (
        <>
          <DataStatusBanner token={user?.token} season={selected.code} />
          <ScoreExplainer className="mb-6" />

          {rankData.slice(0, 3).length > 0 && (
            <section className="mb-8">
              <h2 className="text-lg font-semibold text-gray-700 mb-3">🥇 Top 3</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {rankData.slice(0, 3).map((p) => <PodiumCard key={p.user_id} player={p} />)}
              </div>
            </section>
          )}

          <section className="mb-10">
            <h2 className="text-lg font-semibold text-gray-700 mb-3">📋 Tableau complet</h2>
            <div className="overflow-x-auto rounded-xl border border-gray-200">
              <table className="w-full text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    {TABLE_COLUMNS.map(({ label: h, hint, icon }) => (
                      <th key={h} className="text-left px-4 py-3 font-medium text-gray-600">
                        {hint ? (
                          <span title={hint} className="cursor-help border-b border-dotted border-gray-400 whitespace-nowrap">
                            {h} <span className="text-xs">{icon}</span>
                          </span>
                        ) : h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {rankData.map((p) => {
                    const isMe = p.user_id === user?.user_id;
                    return (
                      <tr key={p.user_id} className={isMe ? "bg-blue-50 font-medium" : "hover:bg-gray-50"}>
                        <td className="px-4 py-3 text-gray-400">{p.rank}</td>
                        <td className="px-4 py-3">{p.username}{isMe && " 👤"}</td>
                        <td className="px-4 py-3 font-bold text-blue-700">{p.total_points}</td>
                        <td className="px-4 py-3">{p.men_points}</td>
                        <td className="px-4 py-3">{p.women_points}</td>
                        <td className="px-4 py-3">{p.globe_points}</td>
                        <td className="px-4 py-3">{p.race_points}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="mb-6">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-3">
              <h2 className="text-lg font-semibold text-gray-700">
                {CHART_METRICS.find((m) => m.key === chartMetric)?.icon}{" "}
                {CHART_METRICS.find((m) => m.key === chartMetric)?.label}
              </h2>
              <div className="flex bg-gray-100 p-1 rounded-xl gap-1 flex-wrap">
                {CHART_METRICS.map(({ key, label, icon }) => (
                  <button
                    key={key}
                    onClick={() => setChartMetric(key)}
                    className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-colors ${
                      chartMetric === key
                        ? "bg-white shadow text-blue-600"
                        : "text-gray-500 hover:text-gray-700"
                    }`}
                  >
                    {icon} {label}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-xs text-gray-500 -mt-1 mb-3">
              {CHART_METRICS.find((m) => m.key === chartMetric)?.caption}
            </p>
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <ResponsiveContainer key={viewportWidth} width="100%" height={300}>
                <BarChart data={chartRows} margin={{ top: 20, right: 12, left: 0, bottom: 45 }}>
                  <XAxis
                    dataKey="username"
                    tick={{ fontSize: 12 }}
                    angle={-45}
                    textAnchor="end"
                    interval={0}
                    tickFormatter={(name: string) => (name.length > 12 ? `${name.slice(0, 11)}…` : name)}
                  />
                  <YAxis tick={{ fontSize: 12 }} />
                  {chartMetric === "races" ? <Tooltip content={RacesTooltip} /> : <Tooltip />}
                  {/* Barres empilées : acquis à la base, projection au-dessus. Le total est
                      porté par le segment du haut (voir label_on_* dans chartRows) — un
                      segment de hauteur 0 n'affiche pas d'étiquette. */}
                  {chartMetric === "total" && [
                    <Bar key="acquis" dataKey="race_points" name="✅ Acquis" stackId="total" fill={ACQUIS_COLOR}>
                      <LabelList dataKey="label_on_acquis" position="top" style={{ fontSize: 12 }} />
                    </Bar>,
                    <Bar key="projection" dataKey="projection_points" name="📸 Projection" stackId="total" fill={PROJECTION_COLOR} radius={[4,4,0,0]}>
                      <LabelList dataKey="label_on_projection" position="top" style={{ fontSize: 12 }} />
                    </Bar>,
                  ]}
                  {/* Tableau, pas <>...</> : Recharts lit children directement et ne déplie pas les Fragments */}
                  {chartMetric === "gender" && [
                    <Bar key="men" dataKey="men_points" name="Hommes" fill="#3b82f6" radius={[4,4,0,0]} />,
                    <Bar key="women" dataKey="women_points" name="Femmes" fill="#ec4899" radius={[4,4,0,0]} />,
                  ]}
                  {chartMetric === "globes" && (
                    <Bar dataKey="globe_points" name="Globes" fill="#10b981" radius={[4,4,0,0]}>
                      <LabelList dataKey="globe_points" position="top" style={{ fontSize: 12 }} />
                    </Bar>
                  )}
                  {chartMetric === "races" && (
                    <Bar
                      dataKey="race_points"
                      name="Courses"
                      fill="#f59e0b"
                      radius={[4,4,0,0]}
                      cursor="pointer"
                      onClick={(entry: { payload?: PlayerPoints }) => entry.payload && setRaceWinsPlayer(entry.payload)}
                    >
                      <LabelList dataKey="race_points" position="top" style={{ fontSize: 12 }} />
                    </Bar>
                  )}
                </BarChart>
              </ResponsiveContainer>
              {/* Légende maison, en dehors du SVG : sous les étiquettes de joueurs
                  (inclinées), jamais en compétition d'espace avec elles. */}
              {chartMetric === "total" && (
                <div className="flex items-center justify-center gap-4 mt-2 text-xs text-gray-600">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: ACQUIS_COLOR }} /> ✅ Acquis (Courses)
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: PROJECTION_COLOR }} /> 📸 Projection (Hommes + Femmes + Globes)
                  </span>
                </div>
              )}
              {chartMetric === "gender" && (
                <div className="flex items-center justify-center gap-4 mt-2 text-xs text-gray-600">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-blue-500" /> Hommes
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-pink-500" /> Femmes
                  </span>
                </div>
              )}
              {chartMetric === "races" && (
                <p className="text-center text-xs text-gray-400 mt-2">🔍 Clique sur une barre pour voir les bons pronos du joueur</p>
              )}
            </div>
          </section>

          {raceWinsPlayer && user && (
            <RaceWinsModal
              key={raceWinsPlayer.user_id}
              player={raceWinsPlayer}
              token={user.token}
              season={selected.code}
              onClose={() => setRaceWinsPlayer(null)}
            />
          )}
        </>
      )}

      {/* ── Vue Évolution ── */}
      {view === "evolution" && (
        <>
          {evoLoading ? (
            <div className="flex justify-center items-center min-h-[40vh] text-gray-400">
              Calcul de l&apos;évolution… (peut prendre quelques secondes)
            </div>
          ) : chartData.length === 0 ? (
            <p className="text-gray-500 text-sm">
              📅 Reviens après le premier week-end de courses pour voir l&apos;évolution des scores (un point par week-end terminé).
            </p>
          ) : (
            <>
              <div className="mb-6 p-3 bg-yellow-50 border border-yellow-200 rounded-xl text-yellow-800 text-sm">
                ⚠️ Cette vue n&apos;est actualisée qu&apos;à la fin de chaque week-end de compétitions.
              </div>

              <section className="mb-10">
                <h2 className="text-lg font-semibold text-gray-700 mb-3">📈 Évolution des points</h2>
                <p className="text-xs text-gray-400 mb-2">Survolez un point pour voir le détail du week-end · Cliquez sur un nom dans la légende pour voir son score détaillé</p>
                <div className="bg-white border border-gray-200 rounded-xl p-4">
                  <ResponsiveContainer key={viewportWidth} width="100%" height={420}>
                    <LineChart data={chartData} margin={{ top: 10, right: 20, left: 0, bottom: 45 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                      <XAxis
                        dataKey="venue"
                        tick={{ fontSize: 12 }}
                        angle={-45}
                        textAnchor="end"
                        interval={0}
                        tickFormatter={(name: string) => (name.length > 12 ? `${name.slice(0, 11)}…` : name)}
                      />
                      <YAxis tick={{ fontSize: 12 }} />
                      <Tooltip
                        content={(props: TooltipContentProps) => (
                          <EvoTooltip
                            active={props.active}
                            payload={props.payload as unknown as EvoPayloadEntry[]}
                            label={props.label as string | undefined}
                            fullEvolution={fullEvolution}
                          />
                        )}
                      />
                      {players.map((username, i) => {
                        const isMe = username === myUsername;
                        return (
                          <Line
                            key={username}
                            type="monotone"
                            dataKey={username}
                            stroke={isMe ? "#ef4444" : COLORS[i % COLORS.length]}
                            strokeWidth={isMe ? 3 : 1.5}
                            dot={false}
                            activeDot={{
                              r: 5,
                              cursor: "pointer",
                              onClick: () => {
                                const userId = usernameToUserId.get(username);
                                if (userId) router.push(`/ligue/classement/detail?userId=${userId}`);
                              },
                            }}
                            opacity={isMe ? 1 : 0.6}
                          />
                        );
                      })}
                    </LineChart>
                  </ResponsiveContainer>
                  {/* Légende maison, en dehors du SVG : sous les étiquettes de
                      week-ends (inclinées), jamais en compétition d'espace
                      avec elles. Garde le clic vers le détail du joueur. */}
                  <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 mt-3 text-xs">
                    {players.map((username, i) => {
                      const isMe = username === myUsername;
                      return (
                        <button
                          key={username}
                          onClick={() => {
                            const userId = usernameToUserId.get(username);
                            if (userId) router.push(`/ligue/classement/detail?userId=${userId}`);
                          }}
                          className={`flex items-center gap-1.5 hover:underline ${isMe ? "font-semibold text-gray-900" : "text-gray-600"}`}
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: isMe ? "#ef4444" : COLORS[i % COLORS.length] }}
                          />
                          {username}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>

              <section>
                <h2 className="text-lg font-semibold text-gray-700 mb-3">📋 Détail par week-end</h2>
                <div className="overflow-x-auto rounded-xl border border-gray-200">
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50">
                      <tr>
                        <th className="text-left px-4 py-3 font-medium text-gray-600">Joueur</th>
                        {venues.map((v) => (
                          <th key={v} className="text-left px-4 py-3 font-medium text-gray-600">{v}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {pivot.map((row) => {
                        const isMe = row["Joueur"] === myUsername;
                        return (
                          <tr key={row["Joueur"]} className={isMe ? "bg-blue-50 font-medium" : "hover:bg-gray-50"}>
                            <td className="px-4 py-3">{row["Joueur"]}{isMe && " 👤"}</td>
                            {venues.map((v) => (
                              <td key={v} className="px-4 py-3">{row[v] ?? 0}</td>
                            ))}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </>
      )}
    </main>
    </SeasonGuard>
  );
}
