"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import { classement, score, PlayerPoints, RaceScoreDetail } from "@/lib/api";
import { useSeason } from "@/context/SeasonContext";
import SeasonGuard from "@/components/SeasonGuard";
import EvolutionView from "@/components/EvolutionView";
import ScoreExplainer from "@/components/ScoreExplainer";
import DataStatusBanner from "@/components/DataStatusBanner";
import { SCORE_HINTS } from "@/lib/scoreHints";
import {
  BarChart, Bar, XAxis, YAxis, Tooltip,
  ResponsiveContainer, LabelList,
} from "recharts";

// ─── Types ───────────────────────────────────────────────────────────────────

type View = "classement" | "evolution";
type ChartMetric = "total" | "gender" | "globes" | "races";

// ─── Constantes ──────────────────────────────────────────────────────────────

const MEDALS = ["🥇", "🥈", "🥉"];

const CHART_METRICS: { key: ChartMetric; label: string; icon: string; caption: string }[] = [
  { key: "total",  label: "Classement général",     icon: "📊",
    caption: "📸 Projection (points saison, d'après le classement général IBU actuel) + ✅ points courses acquis" },
  { key: "gender", label: "Top 5 général H vs F",    icon: "👥",
    caption: "📸 Projection — points des top 5 général hommes et femmes, d'après le classement IBU actuel, évolue après chaque course" },
  { key: "globes", label: "Petits globes",           icon: "🌍",
    caption: "📸 Projection — d'après les leaders actuels de chaque discipline, évolue après chaque course" },
  { key: "races",  label: "Courses",                 icon: "🎯",
    caption: "✅ Points acquis définitivement" },
];

// Couleurs "projection" vs "acquis", reprises dans le graphe Classement général
const PROJECTION_COLOR = "#6366f1";
const ACQUIS_COLOR = "#f59e0b";

// Colonne "Joueur" figée quand un tableau défile horizontalement (mobile).
// Toujours y ajouter un fond opaque : les autres colonnes passent dessous.
const STICKY_PLAYER = "sticky z-10 shadow-[1px_0_0_var(--color-gray-200)] sm:shadow-none";
// "Rang", figé devant "Joueur" : largeur fixe, car "Joueur" se cale dessus (left-14)
const STICKY_RANK = "sticky left-0 z-10 w-14 min-w-14 max-w-14 pl-3 pr-1";

// En-têtes du tableau complet — infobulle au survol pour les colonnes de points
const TABLE_COLUMNS: { label: string; hint?: string; icon?: string }[] = [
  { label: "Rang" },
  { label: "Joueur" },
  { label: "Total",   ...SCORE_HINTS.total },
  { label: "Top 5 H", ...SCORE_HINTS.men },
  { label: "Top 5 F", ...SCORE_HINTS.women },
  { label: "Petits globes", ...SCORE_HINTS.globes },
  { label: "Courses", ...SCORE_HINTS.races },
];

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
          className="block mt-4 rounded-full border border-blue-200 bg-blue-50 px-4 py-2 text-center text-sm font-medium text-blue-700 hover:bg-blue-100 transition-colors"
        >
          Voir le détail de ses points
        </Link>
      </div>
    </div>
  );
}

// ─── Composants ──────────────────────────────────────────────────────────────

/** Pseudo cliquable vers le détail du score (même style que la vue Évolution). */
function PlayerLink({ player }: { player: PlayerPoints }) {
  return (
    <Link
      href={`/ligue/classement/detail?userId=${encodeURIComponent(player.user_id)}`}
      title="Voir le détail de son score"
      className="truncate underline decoration-gray-300 underline-offset-4 hover:decoration-current"
    >
      {player.username}
    </Link>
  );
}

const SUB_SCORES = [
  { key: "men_points",   icon: "🧔", label: "Top 5 H",       hint: SCORE_HINTS.men.hint },
  { key: "women_points", icon: "👩", label: "Top 5 F",       hint: SCORE_HINTS.women.hint },
  { key: "globe_points", icon: "🌍", label: "Petits globes", hint: SCORE_HINTS.globes.hint },
  { key: "race_points",  icon: "🎯", label: "Courses",       hint: SCORE_HINTS.races.hint },
] as const;

function PodiumCard({ player, isMe }: { player: PlayerPoints; isMe: boolean }) {
  return (
    <div className={`border rounded-xl p-4 shadow-sm ${isMe ? "bg-blue-50 border-blue-200" : "bg-white border-gray-200"}`}>
      <div className="flex items-center gap-3 mb-3">
        <span className="text-3xl leading-none">{MEDALS[player.rank! - 1]}</span>
        <span className="min-w-0 flex-1 font-bold text-gray-900 truncate"><PlayerLink player={player} /></span>
        <span className="shrink-0 text-2xl font-bold text-blue-600 tabular-nums">
          {player.total_points} <span className="text-sm font-semibold">pts</span>
        </span>
      </div>
      <dl className="grid grid-cols-2 gap-2">
        {SUB_SCORES.map(({ key, icon, label, hint }) => (
          <div key={key} title={hint} className={`rounded-lg px-3 py-1.5 cursor-help ${isMe ? "bg-white" : "bg-gray-50"}`}>
            <dt className="text-xs text-gray-500 whitespace-nowrap">{icon} {label}</dt>
            <dd className="font-bold text-gray-900 tabular-nums">{player[key]}</dd>
          </div>
        ))}
      </dl>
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

  // Graphe Classement général : part "acquis" (courses, à la base) vs "projection" (points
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

  if (rankLoading) return (
    <div className="flex justify-center items-center min-h-[60vh] text-gray-400">Chargement...</div>
  );

  return (
    <SeasonGuard>
    <main className="max-w-7xl mx-auto px-4 py-8">
      {/* Titre + toggle */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 min-w-0">
          <h1 className="text-2xl font-bold text-gray-900">🏆 Classement du Ski Club</h1>
          {currentLeague && (
            <span className="max-w-full truncate px-3 py-1 rounded-full border border-violet-200 bg-violet-100 text-violet-800 text-base font-semibold">
              {currentLeague.name}
            </span>
          )}
        </div>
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
            📈 Évolution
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
                {rankData.slice(0, 3).map((p) => <PodiumCard key={p.user_id} player={p} isMe={p.user_id === user?.user_id} />)}
              </div>
            </section>
          )}

          <section className="mb-10">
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
                    <Bar key="men" dataKey="men_points" name="Top 5 Hommes" fill="#3b82f6" radius={[4,4,0,0]} />,
                    <Bar key="women" dataKey="women_points" name="Top 5 Femmes" fill="#ec4899" radius={[4,4,0,0]} />,
                  ]}
                  {chartMetric === "globes" && (
                    <Bar dataKey="globe_points" name="Petits globes" fill="#10b981" radius={[4,4,0,0]}>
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
                    <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: PROJECTION_COLOR }} /> 📸 Projection (Top 5 H + Top 5 F + Petits globes)
                  </span>
                </div>
              )}
              {chartMetric === "gender" && (
                <div className="flex items-center justify-center gap-4 mt-2 text-xs text-gray-600">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-blue-500" /> Top 5 général Hommes
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-pink-500" /> Top 5 général Femmes
                  </span>
                </div>
              )}
              {chartMetric === "races" && (
                <p className="text-center text-xs text-gray-400 mt-2">🔍 Clique sur une barre pour voir les bons pronos du joueur</p>
              )}
            </div>
          </section>

          <section className="mb-6">
            <h2 className="text-lg font-semibold text-gray-700 mb-3">📋 Tableau complet</h2>
            <p className="text-sm text-gray-500 -mt-2 mb-3">Clique sur un pseudo pour voir le détail de son score.</p>
            {/* Même style que le classement de Mes Résultats */}
            {/* Marge sur le cadre, pas sur la zone qui défile : sinon les colonnes
                réapparaissent à gauche de la colonne figée */}
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-3">
            <div className="overflow-x-auto">
              <table className="w-full text-sm tabular-nums">
                <thead>
                  <tr className="text-[11px] uppercase tracking-wide text-gray-500">
                    {TABLE_COLUMNS.map(({ label: h, hint, icon }, ci) => (
                      <th
                        key={h}
                        title={hint}
                        className={`bg-gray-50 py-2.5 font-semibold whitespace-nowrap ${hint ? "text-right cursor-help" : "text-left"} ${h === "Joueur" ? `${STICKY_PLAYER} left-14` : ""} ${
                          ci === 0 ? `${STICKY_RANK} rounded-l-lg` : ci === TABLE_COLUMNS.length - 1 ? "rounded-r-lg pl-2 pr-3" : "px-2"
                        }`}
                      >
                        {icon && <span className="opacity-70">{icon} </span>}{h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rankData.map((p) => {
                    const isMe = p.user_id === user?.user_id;
                    const medal = p.rank ? MEDALS[p.rank - 1] : undefined;
                    return (
                      <tr
                        key={p.user_id}
                        className={`group border-t border-gray-100 ${
                          isMe ? "bg-blue-50" : "hover:bg-gray-50"
                        }`}
                      >
                        <td className={`${STICKY_RANK} py-2 text-gray-400 ${isMe ? "bg-blue-50 shadow-[inset_3px_0_0_var(--color-blue-500)]" : "bg-white group-hover:bg-gray-50"}`}>
                          {medal ? <span className="text-base leading-none">{medal}</span> : p.rank}
                        </td>
                        <td className={`${STICKY_PLAYER} left-14 py-2 px-2 ${isMe ? "bg-blue-50 font-semibold text-blue-800" : "bg-white group-hover:bg-gray-50 text-gray-700"}`}>
                          <span className="flex items-center gap-1.5 max-w-32 sm:max-w-none">
                            <PlayerLink player={p} />
                            {isMe && <span className="shrink-0 rounded-full bg-blue-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">toi</span>}
                          </span>
                        </td>
                        <td className="py-2 px-2 text-right font-bold text-gray-900">{p.total_points}</td>
                        <td className="py-2 px-2 text-right text-gray-600">{p.men_points}</td>
                        <td className="py-2 px-2 text-right text-gray-600">{p.women_points}</td>
                        <td className="py-2 px-2 text-right text-gray-600">{p.globe_points}</td>
                        <td className="py-2 pl-2 pr-3 text-right text-gray-600">{p.race_points}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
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
      {view === "evolution" && user && (
        <EvolutionView
          token={user.token}
          myUserId={user.user_id}
          season={selected.code}
          leagueId={currentLeague?.league_id ?? null}
          viewportWidth={viewportWidth}
        />
      )}
    </main>
    </SeasonGuard>
  );
}
