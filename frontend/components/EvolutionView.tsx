"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer,
  type TooltipContentProps,
} from "recharts";
import { classement, leagues } from "@/lib/api";
import { buildEvolution, spreadLabels, weekendHighlights } from "@/lib/evolution";
import type { Evolution, EvoPlayer, EvoStep, Highlight } from "@/lib/evolution";
import { ordinal } from "@/lib/seasonPicks";

type Mode = "points" | "rank";

const MY_COLOR = "#2563eb";
const MUTED_COLOR = "#d1d5db";
// Couleurs des joueurs mis en avant : toutes distinctes, et jamais mon bleu
const PALETTE = ["#ef4444", "#10b981", "#f59e0b", "#8b5cf6", "#ec4899", "#06b6d4", "#84cc16", "#92400e"];

const MEDALS = ["🥇", "🥈", "🥉"];
const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);
const shorten = (name: string, max: number) => (name.length > max ? `${name.slice(0, max - 1)}…` : name);
const detailHref = (userId: string) => `/ligue/classement/detail?userId=${encodeURIComponent(userId)}`;

// ── Le week-end en bref ───────────────────────────────────

function HighlightTile({ icon, title, highlight, unit, empty, className }: {
  icon: string; title: string; highlight: Highlight | null; unit: (n: number) => string; empty: string; className: string;
}) {
  const names = highlight?.names ?? [];
  return (
    <div className={`min-w-0 rounded-xl border px-4 py-3 ${className}`}>
      <p className="text-sm">{icon} {title}</p>
      {highlight ? (
        <p className="mt-1 flex items-baseline justify-between gap-2">
          <span className="font-bold truncate" title={names.join(", ")}>
            {names.slice(0, 2).join(", ")}{names.length > 2 && ` et ${names.length - 2} autre${names.length > 3 ? "s" : ""}`}
          </span>
          <span className="shrink-0 font-bold tabular-nums">{unit(highlight.value)}</span>
        </p>
      ) : (
        <p className="mt-1 text-sm opacity-70">{empty}</p>
      )}
    </div>
  );
}

function WeekendSummary({ evolution }: { evolution: Evolution }) {
  const { bestGain, bestClimb, worstFall } = weekendHighlights(evolution);
  const places = (n: number) => `${n} place${n > 1 ? "s" : ""}`;
  return (
    <section className="mb-8">
      <h2 className="text-lg font-semibold text-gray-700 mb-3">
        ⚡ Le dernier week-end en bref <span className="font-normal text-gray-500">· {evolution.venues[evolution.venues.length - 1]}</span>
      </h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <HighlightTile
          icon="🚀" title="Plus gros gain" highlight={bestGain} unit={(n) => `+${n} pts`}
          empty="Personne n'a gagné de points" className="bg-blue-50 border-blue-200 text-blue-900"
        />
        <HighlightTile
          icon="📈" title="Plus belle remontée" highlight={bestClimb} unit={(n) => `▲ ${places(n)}`}
          empty="Aucun changement au classement" className="bg-emerald-50 border-emerald-200 text-emerald-900"
        />
        <HighlightTile
          icon="📉" title="Plus grosse chute" highlight={worstFall} unit={(n) => `▼ ${places(n)}`}
          empty="Aucun changement au classement" className="bg-amber-50 border-amber-200 text-amber-900"
        />
      </div>
    </section>
  );
}

// ── Graphe ────────────────────────────────────────────────

/** Infobulle courte : seulement les joueurs en couleur. */
function EvoTooltip({ active, label, evolution, colors }: {
  active?: boolean; label?: string | number; evolution: Evolution; colors: Map<string, string>;
}) {
  if (!active || label === undefined) return null;
  const i = Number(label);
  const shown = evolution.players
    .flatMap((p) => {
      const step = p.steps[i];
      const color = colors.get(p.user_id);
      return step && color ? [{ player: p, step, color }] : [];
    })
    .sort((a, b) => a.step.rank - b.step.rank);
  if (shown.length === 0) return null;
  return (
    <div className="bg-white border border-gray-200 rounded-xl shadow-lg px-4 py-3 text-sm max-w-64">
      <p className="font-semibold text-gray-800 mb-2">{evolution.venues[i]}</p>
      <ul className="space-y-2">
        {shown.map(({ player, step, color }) => (
          <li key={player.user_id}>
            <p className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: color }} />
              <span className="font-medium text-gray-800 truncate">{player.username}</span>
              <span className="ml-auto shrink-0 pl-2 font-bold text-gray-900 tabular-nums">{step.points} pts · {ordinal(step.rank)}</span>
            </p>
            {step.gain !== null && (
              <p className="ml-4.5 text-xs text-gray-500">
                {step.gain === 0 ? "Stable" : signed(step.gain)} ce week-end
                {step.parts.length > 0 && <span className="block text-gray-400">{step.parts.map((x) => `${x.label} ${signed(x.value)}`).join(" · ")}</span>}
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

const CHART_HEIGHT = 420;
const MARGIN = { top: 10, bottom: 45 };
// Hauteur utile du tracé : moins les marges et l'axe du bas (30px, défaut Recharts)
const PLOT_HEIGHT = CHART_HEIGHT - MARGIN.top - MARGIN.bottom - 30;
const LABEL_GAP = 15;

function EvolutionChart({ evolution, colors, mode, viewportWidth, myUserId, onToggle }: {
  myUserId: string; onToggle: (userId: string) => void;
  evolution: Evolution; colors: Map<string, string>; mode: Mode; viewportWidth: number | null;
}) {
  const { venues, players } = evolution;
  const last = venues.length - 1;
  // Abscisse = numéro du week-end : deux étapes peuvent avoir lieu au même endroit
  const rows = venues.map((_, i) => {
    const row: Record<string, number | null> = { week: i };
    players.forEach((p) => {
      const step = p.steps[i];
      row[p.user_id] = step ? (mode === "points" ? step.points : step.rank) : null;
    });
    return row;
  });
  const points = players.flatMap((p) => p.steps.flatMap((s) => (s ? [s.points] : [])));
  const domain: [number, number] = [
    Math.floor(Math.min(...points) / 50) * 50,
    Math.max(Math.ceil(Math.max(...points) / 50) * 50, 50),
  ];
  // Noms au bout des lignes. En mode Points, des scores proches se
  // chevaucheraient : on décale les étiquettes juste ce qu'il faut.
  const labelled = players.filter((p) => p.steps[last]);
  const fits = labelled.length * LABEL_GAP <= PLOT_HEIGHT; // sinon, noms des joueurs en couleur seulement
  const named = fits ? labelled : labelled.filter((p) => colors.has(p.user_id));
  const natural = named.map((p) => ((domain[1] - p.steps[last]!.points) / (domain[1] - domain[0])) * PLOT_HEIGHT);
  const spread = spreadLabels(natural, LABEL_GAP, PLOT_HEIGHT);
  const labelShift = new Map(named.map((p, i) => [p.user_id, mode === "points" ? spread[i] - natural[i] : 0]));

  // Les joueurs en couleur sont dessinés en dernier, par-dessus les gris
  const drawn = [...players].sort((a, b) => Number(colors.has(a.user_id)) - Number(colors.has(b.user_id)));

  return (
    <ResponsiveContainer key={viewportWidth} width="100%" height={CHART_HEIGHT}>
      <LineChart data={rows} margin={{ ...MARGIN, right: 96, left: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
        <XAxis
          dataKey="week"
          tick={{ fontSize: 12 }}
          angle={-45}
          textAnchor="end"
          interval={0}
          tickFormatter={(i: number) => shorten(venues[i] ?? "", 12)}
        />
        {mode === "points" ? (
          <YAxis key="points" domain={domain} width={44} tick={{ fontSize: 12 }} />
        ) : (
          <YAxis
            key="rank"
            reversed
            domain={[1, players.length]}
            ticks={players.map((_, i) => i + 1)}
            interval={0}
            width={44}
            padding={{ top: 12, bottom: 12 }}
            tick={{ fontSize: 12 }}
            tickFormatter={ordinal}
          />
        )}
        <Tooltip
          content={(props: TooltipContentProps) => (
            <EvoTooltip active={props.active} label={props.label} evolution={evolution} colors={colors} />
          )}
        />
        {drawn.map((p) => {
          const color = colors.get(p.user_id);
          return (
            <Line
              key={p.user_id}
              type="linear"
              dataKey={p.user_id}
              stroke={color ?? MUTED_COLOR}
              strokeWidth={color === MY_COLOR ? 3.5 : color ? 2.5 : 1.5}
              dot={{ r: color ? 4 : 2.5, fill: color ?? MUTED_COLOR, strokeWidth: 0 }}
              activeDot={color ? { r: 6 } : false}
              isAnimationActive={false}
              label={({ x, y, index }: { x?: number | string; y?: number | string; index?: number }) => {
                const shift = labelShift.get(p.user_id);
                if (index !== last || shift === undefined) return <g />;
                const isMe = p.user_id === myUserId;
                const px = Number(x), py = Number(y);
                return (
                  <g onClick={isMe ? undefined : () => onToggle(p.user_id)} style={isMe ? undefined : { cursor: "pointer" }}>
                    {Math.abs(shift) > 3 && (
                      <line x1={px + 6} y1={py} x2={px + 14} y2={py + shift} stroke={color ?? MUTED_COLOR} />
                    )}
                    <text x={px + 17} y={py + shift} dy={4} fontSize={12} fontWeight={color ? 600 : 400} fill={color ?? "#6b7280"}>
                      {shorten(p.username, 11)}
                    </text>
                  </g>
                );
              }}
            />
          );
        })}
        {/* Lignes invisibles mais épaisses : cliquer pile sur une courbe fine serait pénible */}
        {drawn.filter((p) => p.user_id !== myUserId).map((p) => (
          <Line
            key={`hit-${p.user_id}`}
            type="linear"
            dataKey={p.user_id}
            stroke="transparent"
            strokeWidth={14}
            dot={false}
            activeDot={false}
            isAnimationActive={false}
            onClick={() => onToggle(p.user_id)}
            style={{ cursor: "pointer" }}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

// ── Tableau ───────────────────────────────────────────────

// Colonnes figées (mobile). Largeur de "Rang" fixe : "Joueur" se cale dessus.
const STICKY_RANK = "sticky left-0 z-10 w-18 min-w-18 max-w-18 pl-3 pr-1";
const STICKY_PLAYER = "sticky left-18 z-10 px-2 shadow-[1px_0_0_var(--color-gray-200)] sm:shadow-none";

function RankChange({ change }: { change: number | null }) {
  if (!change) return null;
  return (
    <span
      title={`${Math.abs(change)} place${Math.abs(change) > 1 ? "s" : ""} ${change > 0 ? "gagnée" : "perdue"}${Math.abs(change) > 1 ? "s" : ""} au dernier week-end`}
      className={`text-xs font-semibold ${change > 0 ? "text-green-600" : "text-red-600"}`}
    >
      {change > 0 ? "▲" : "▼"}{Math.abs(change)}
    </span>
  );
}

function StepCell({ step }: { step: EvoStep | null }) {
  if (!step) return <span className="text-gray-300">—</span>;
  return (
    <>
      <span className="block font-semibold text-gray-900">{step.points}</span>
      {step.gain !== null && (
        <span className={`block text-xs ${step.gain > 0 ? "text-green-600" : step.gain < 0 ? "text-red-600" : "text-gray-400"}`}>
          {step.gain === 0 ? "=" : signed(step.gain)}
        </span>
      )}
    </>
  );
}

function EvolutionTable({ evolution, myUserId }: { evolution: Evolution; myUserId: string }) {
  const { venues, players } = evolution;
  return (
    // Marge sur le cadre, pas sur la zone qui défile (voir Classement du Ski Club)
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-3">
      <div className="overflow-x-auto">
        <table className="w-full text-sm tabular-nums">
          <thead>
            <tr className="text-[11px] uppercase tracking-wide text-gray-500">
              <th className={`${STICKY_RANK} bg-gray-50 rounded-l-lg py-2.5 text-left font-semibold`}>Rang</th>
              <th className={`${STICKY_PLAYER} bg-gray-50 py-2.5 text-left font-semibold`}>Joueur</th>
              {venues.map((v, i) => (
                <th key={i} className={`bg-gray-50 py-2.5 px-3 text-right font-semibold whitespace-nowrap ${i === venues.length - 1 ? "rounded-r-lg" : ""}`}>{v}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {players.map((p) => {
              const isMe = p.user_id === myUserId;
              const step = p.steps[venues.length - 1];
              const bg = isMe ? "bg-blue-50" : "bg-white group-hover:bg-gray-50";
              return (
                <tr key={p.user_id} className={`group border-t border-gray-100 ${isMe ? "bg-blue-50" : "hover:bg-gray-50"}`}>
                  <td className={`${STICKY_RANK} ${bg} py-2 text-gray-400 ${isMe ? "shadow-[inset_3px_0_0_var(--color-blue-500)]" : ""}`}>
                    <span className="flex items-center gap-1">
                      {step && (MEDALS[step.rank - 1] ? <span className="text-base leading-none">{MEDALS[step.rank - 1]}</span> : step.rank)}
                      <RankChange change={step?.rankChange ?? null} />
                    </span>
                  </td>
                  <td className={`${STICKY_PLAYER} ${bg} py-2`}>
                    <span className="flex items-center gap-1.5 max-w-32 sm:max-w-none">
                      <Link
                        href={detailHref(p.user_id)}
                        title="Voir le détail de son score"
                        className={`truncate underline decoration-gray-300 underline-offset-4 hover:decoration-current ${isMe ? "font-semibold text-blue-800" : "text-gray-700"}`}
                      >
                        {p.username}
                      </Link>
                      {isMe && <span className="shrink-0 rounded-full bg-blue-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">toi</span>}
                    </span>
                  </td>
                  {venues.map((_, i) => (
                    <td key={i} className="py-2 px-3 text-right"><StepCell step={p.steps[i]} /></td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Vue complète ──────────────────────────────────────────

function PlayerPill({ player, color, isMe, onToggle }: {
  player: EvoPlayer; color?: string; isMe: boolean; onToggle: () => void;
}) {
  const dot = <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: color ?? MUTED_COLOR }} />;
  const base = "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm";
  if (isMe) return <span className={`${base} border-blue-200 bg-blue-50 font-semibold text-blue-800`}>{dot}{player.username}</span>;
  return (
    <button
      onClick={onToggle}
      aria-pressed={!!color}
      className={`${base} transition-colors ${color ? "border-gray-300 bg-gray-100 font-medium text-gray-900" : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50"}`}
    >
      {dot}{player.username}
    </button>
  );
}

function EvolutionContent({ evolution, myUserId, viewportWidth }: {
  evolution: Evolution; myUserId: string; viewportWidth: number | null;
}) {
  const { players, venues } = evolution;
  const [mode, setMode] = useState<Mode>("points");
  // Joueurs mis en couleur, avec leur teinte. Si je n'ai pas de pronos, on part du leader.
  const [picked, setPicked] = useState<{ id: string; color: string }[]>(() =>
    players.some((p) => p.user_id === myUserId) ? [] : [{ id: players[0].user_id, color: PALETTE[0] }]
  );

  function toggle(id: string) {
    setPicked((prev) => {
      if (prev.some((x) => x.id === id)) return prev.filter((x) => x.id !== id);
      // Palette épuisée : le plus ancien laisse sa place
      const kept = prev.length >= PALETTE.length ? prev.slice(1) : prev;
      const color = PALETTE.find((c) => !kept.some((x) => x.color === c))!;
      return [...kept, { id, color }];
    });
  }

  const colors = new Map(picked.map((x) => [x.id, x.color]));
  colors.set(myUserId, MY_COLOR);

  return (
    <>
      {venues.length > 1 && <WeekendSummary evolution={evolution} />}

      <section className="mb-10">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <h2 className="text-lg font-semibold text-gray-700">📈 Évolution du club</h2>
          <div className="flex bg-gray-100 p-1 rounded-xl gap-1">
            {([["points", "Points"], ["rank", "Rang"]] as const).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setMode(key)}
                aria-pressed={mode === key}
                className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                  mode === key ? "bg-white shadow text-blue-600" : "text-gray-500 hover:text-gray-700"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="bg-white border border-gray-200 rounded-xl p-4">
          <p className="text-sm text-gray-500 mb-2">Clique sur une courbe ou un nom pour mettre un joueur en couleur et te comparer.</p>
          <div className="flex flex-wrap gap-2 mb-4">
            {players.map((p) => (
              <PlayerPill
                key={p.user_id}
                player={p}
                color={colors.get(p.user_id)}
                isMe={p.user_id === myUserId}
                onToggle={() => toggle(p.user_id)}
              />
            ))}
          </div>
          <EvolutionChart evolution={evolution} colors={colors} mode={mode} viewportWidth={viewportWidth} myUserId={myUserId} onToggle={toggle} />
        </div>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-gray-700 mb-1">📋 Détail par week-end</h2>
        <p className="text-sm text-gray-500 mb-3">Total de points, et gain de chaque week-end en dessous. Clique sur un pseudo pour voir le détail de son score.</p>
        <EvolutionTable evolution={evolution} myUserId={myUserId} />
      </section>
    </>
  );
}

/** Onglet Évolution du Classement du Ski Club. */
export default function EvolutionView({ token, myUserId, season, leagueId, viewportWidth }: {
  token: string; myUserId: string; season: string; leagueId: string | null; viewportWidth: number | null;
}) {
  // `key` = club + saison chargés : on recharge si l'un des deux change
  const key = `${leagueId ?? "global"}-${season}`;
  const [state, setState] = useState<{ key: string; data: Evolution | null; error: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([classement.evolution(season), leagueId ? leagues.get(leagueId, token) : null])
      .then(([evo, league]) => {
        const ids = league && new Set(league.members.map((m) => m.user_id));
        if (!cancelled) setState({ key, data: buildEvolution(evo, ids), error: "" });
      })
      .catch((e: unknown) => {
        if (!cancelled) setState({ key, data: null, error: e instanceof Error ? e.message : "Erreur de chargement" });
      });
    return () => { cancelled = true; };
  }, [key, season, leagueId, token]);

  const evolution = useMemo(() => (state?.key === key ? state.data : null), [state, key]);

  if (state?.key !== key) return (
    <div className="space-y-4" role="status" aria-label="Chargement de l'évolution">
      <div className="h-24 bg-gray-100 rounded-2xl animate-pulse" />
      <div className="h-80 bg-gray-100 rounded-2xl animate-pulse" />
      <div className="h-40 bg-gray-100 rounded-2xl animate-pulse" />
    </div>
  );
  if (!evolution) return (
    <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700">{state.error}</div>
  );
  if (evolution.players.length === 0) return (
    <p className="text-gray-500 text-sm">
      📅 Reviens après le premier week-end de courses pour voir l&apos;évolution des scores (un point par week-end terminé).
    </p>
  );
  return (
    <>
      <p className="text-sm text-gray-500 -mt-4 mb-6">ℹ️ Mis à jour à la fin de chaque week-end de courses.</p>
      <EvolutionContent key={key} evolution={evolution} myUserId={myUserId} viewportWidth={viewportWidth} />
    </>
  );
}
