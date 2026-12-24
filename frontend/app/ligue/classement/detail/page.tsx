"use client";

import { useState, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useSeason } from "@/context/SeasonContext";
import {
  score, leagues, classement,
  ScoreBreakdown, AthleteScoreDetail, GlobeScoreDetail, RaceScoreDetail, LeagueMember, PlayerPoints,
} from "@/lib/api";
import { SCORE_HINTS } from "@/lib/scoreHints";
import { ordinal } from "@/lib/seasonPicks";
import BackLink from "@/components/BackLink";
import Flag from "@/components/Flag";
import ScoreExplainer from "@/components/ScoreExplainer";
import RaceStatusBadge from "@/components/RaceStatusBadge";

// ── Helpers ───────────────────────────────────────────────

const PAGE = "/ligue/classement/detail";
const MEDALS = ["🥇", "🥈", "🥉"];
const GENDER_LABEL: Record<string, string> = { Men: "H", Women: "F" };

const CATEGORIES = [
  { key: "men_points",   icon: "🧔", label: "Top 5 H",       hint: SCORE_HINTS.men.hint,    status: "📸 projection" },
  { key: "women_points", icon: "👩", label: "Top 5 F",       hint: SCORE_HINTS.women.hint,  status: "📸 projection" },
  { key: "globe_points", icon: "🌍", label: "Petits globes", hint: SCORE_HINTS.globes.hint, status: "📸 projection" },
  { key: "race_points",  icon: "🎯", label: "Courses",       hint: SCORE_HINTS.races.hint,  status: "✅ acquis" },
] as const;

const GLOBE_ICONS: Record<string, string> = { sprint: "⚡", pursuit: "🎿", individual: "🎯", mass_start: "🏁" };

const CARD = "bg-white rounded-2xl border border-gray-200 shadow-sm";
const PILL_BUTTON =
  "rounded-full border border-gray-200 bg-white px-3.5 py-1.5 text-sm font-medium text-gray-600 shadow-sm transition-colors hover:border-gray-300 hover:bg-gray-50 hover:text-gray-900";

function Points({ value }: { value: number }) {
  return value > 0
    ? <span className="shrink-0 font-bold text-gray-900 tabular-nums">{value} pts</span>
    : <span className="shrink-0 text-gray-400 tabular-nums">0 pt</span>;
}

function CardHeader({ title, total }: { title: string; total: number }) {
  return (
    <div className="flex items-center justify-between gap-3 mb-2">
      <h3 className="font-semibold text-gray-800">{title}</h3>
      <span className="shrink-0 rounded-full bg-blue-50 border border-blue-200 px-3 py-0.5 text-sm font-bold text-blue-800 tabular-nums">
        {total} pt{total > 1 ? "s" : ""}
      </span>
    </div>
  );
}

// ── Choix du joueur ───────────────────────────────────────

function PlayerPicker({ members, ranking, selectedId, myUserId, onSelect }: {
  members: LeagueMember[]; ranking: PlayerPoints[]; selectedId: string; myUserId: string; onSelect: (id: string) => void;
}) {
  const ranks = new Map(ranking.map((p) => [p.user_id, p.rank ?? null]));
  const rankOf = (id: string) => ranks.get(id) ?? Infinity;
  // Ordre du classement, puis ceux qui n'ont pas de pronos saison
  const sorted = [...members].sort((a, b) =>
    rankOf(a.user_id) === rankOf(b.user_id) ? a.username.localeCompare(b.username) : rankOf(a.user_id) - rankOf(b.user_id)
  );
  return (
    <div className="flex flex-wrap gap-2 mb-6">
      {sorted.map((m) => {
        const active = m.user_id === selectedId;
        const rank = ranks.get(m.user_id);
        return (
          <button
            key={m.user_id}
            onClick={() => onSelect(m.user_id)}
            aria-pressed={active}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors ${
              active
                ? "border-violet-300 bg-violet-100 font-semibold text-violet-800"
                : `border-gray-200 bg-white hover:bg-gray-50 ${rank ? "text-gray-700" : "text-gray-400"}`
            }`}
          >
            {rank && (MEDALS[rank - 1] ?? <span className="text-xs text-gray-400 tabular-nums">{ordinal(rank)}</span>)}
            {m.username}
            {m.user_id === myUserId && <span className="rounded-full bg-blue-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">toi</span>}
          </button>
        );
      })}
    </div>
  );
}

// ── Résumé + comparaison ──────────────────────────────────

/** Écart avec moi, catégorie par catégorie. */
function Comparison({ data, me }: { data: ScoreBreakdown; me: PlayerPoints }) {
  const total = data.total_points - me.total_points;
  const gap = (n: number) => `${Math.abs(n)} pt${Math.abs(n) > 1 ? "s" : ""}`;
  return (
    <div className="mt-4 rounded-xl border border-gray-200 p-4">
      <p className="text-sm text-gray-700 mb-3">
        {total === 0 ? <>Vous êtes <strong>à égalité</strong>.</>
          : total > 0 ? <><strong>{data.username}</strong> a <strong>{gap(total)}</strong> d&apos;avance sur toi.</>
          : <>Tu as <strong>{gap(total)}</strong> d&apos;avance sur <strong>{data.username}</strong>.</>}
      </p>
      <table className="w-full text-sm tabular-nums">
        <thead>
          <tr className="text-xs text-gray-500">
            <th className="pb-1.5 text-left font-medium"><span className="sr-only">Catégorie</span></th>
            <th className="pb-1.5 pl-2 text-right font-medium">Toi</th>
            <th className="pb-1.5 pl-2 text-right font-medium max-w-24 truncate">{data.username}</th>
            <th className="pb-1.5 pl-2 text-right font-medium">Écart pour toi</th>
          </tr>
        </thead>
        <tbody>
          {CATEGORIES.map(({ key, icon, label }) => {
            const diff = me[key] - data[key];
            return (
              <tr key={key} className="border-t border-gray-100">
                <td className="py-2 text-gray-700 whitespace-nowrap">{icon} {label}</td>
                <td className="py-2 pl-2 text-right text-gray-900">{me[key]}</td>
                <td className="py-2 pl-2 text-right text-gray-900">{data[key]}</td>
                <td className={`py-2 pl-2 text-right font-bold ${diff > 0 ? "text-green-600" : diff < 0 ? "text-red-600" : "text-gray-400"}`}>
                  {diff > 0 ? `+${diff}` : diff < 0 ? diff : "="}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Summary({ data, ranking, nbMembers, scope, me, isSelf, comparing, onToggleCompare }: {
  data: ScoreBreakdown; ranking: PlayerPoints[]; nbMembers: number;
  scope: string; // précise le classement du rang, ex. " au général" sans ski club
  me: PlayerPoints | undefined; isSelf: boolean; comparing: boolean; onToggleCompare: () => void;
}) {
  const rank = ranking.find((p) => p.user_id === data.user_id)?.rank;
  const unranked = nbMembers - ranking.length;
  const canCompare = !isSelf && !!me && !!rank;
  return (
    <div className={`${CARD} p-5 mb-8`}>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 mb-4">
        <div className="min-w-0">
          <h2 className="text-xl font-bold text-gray-900 truncate">
            {rank && MEDALS[rank - 1] && `${MEDALS[rank - 1]} `}{data.username}
          </h2>
          {rank && (
            <p className="text-sm text-gray-500">
              {ordinal(rank)} sur {ranking.length}{scope}{unranked > 0 && ` · ${unranked} sans pronos`}
            </p>
          )}
        </div>
        <p className="text-3xl font-bold text-blue-700 tabular-nums">
          {data.total_points} <span className="text-base font-semibold">pts</span>
        </p>
      </div>
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {CATEGORIES.map(({ key, icon, label, hint, status }) => (
          <div key={key} title={hint} className="rounded-xl bg-gray-50 px-3 py-2 cursor-help">
            <dt className="text-xs text-gray-500">{icon} {label}</dt>
            <dd className="text-lg font-bold text-gray-900 tabular-nums">
              {data[key]} <span className="text-[11px] font-normal text-gray-400">{status}</span>
            </dd>
          </div>
        ))}
      </dl>
      {canCompare && (
        <button onClick={onToggleCompare} aria-expanded={comparing} className={`mt-4 ${PILL_BUTTON}`}>
          ⚖️ {comparing ? "Masquer la comparaison" : "Comparer avec moi"}
        </button>
      )}
      {canCompare && comparing && <Comparison data={data} me={me} />}
      <ScoreExplainer className="mt-4" />
    </div>
  );
}

// ── Top 5 ─────────────────────────────────────────────────

const PREDICTED_STYLES = [
  "bg-yellow-400 text-yellow-900",
  "bg-gray-300 text-gray-700",
  "bg-amber-600 text-amber-50",
  "bg-gray-100 text-gray-600",
  "bg-gray-100 text-gray-600",
];

function Top5Card({ title, total, athletes, seasonStarted }: {
  title: string; total: number; athletes: AthleteScoreDetail[]; seasonStarted: boolean;
}) {
  return (
    <div className={`${CARD} p-5`}>
      <CardHeader title={title} total={total} />
      <ul className="divide-y divide-gray-100">
        {athletes.map((a) => (
          <li key={a.predicted_rank} className="flex items-center gap-3 py-2.5 text-sm">
            <span
              title="Place pronostiquée"
              className={`w-9 h-9 shrink-0 rounded-full text-xs font-bold flex items-center justify-center ${PREDICTED_STYLES[a.predicted_rank - 1]}`}
            >
              {ordinal(a.predicted_rank)}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <Flag nation={a.nation} className="shrink-0" />
                <span className="font-medium text-gray-900 truncate">{a.name}</span>
              </span>
              {seasonStarted && (
                <span className={`block mt-0.5 text-xs ${
                  a.exact_rank_bonus ? "font-semibold text-green-600" : a.points > 0 ? "font-semibold text-sky-600" : "text-gray-400"
                }`}>
                  {a.actual_rank === null ? "Hors du top 20" : `Actuellement ${ordinal(a.actual_rank)}`}
                </span>
              )}
            </span>
            <span className="shrink-0 text-right">
              <Points value={a.points} />
              {a.exact_rank_bonus && (
                <span className="block mt-0.5 rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-medium text-green-800">dont bonus +50</span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── Petits globes ─────────────────────────────────────────

/** Place actuelle du prono dans la discipline et retard sur le leader. */
function GlobeGap({ globe }: { globe: GlobeScoreDetail }) {
  if (globe.predicted_rank === undefined) return null; // backend pas encore à jour
  if (!globe.predicted_rank) {
    return <span className="block text-xs text-gray-500">Pas encore de points</span>;
  }
  const gap = globe.leader_points != null && globe.predicted_points != null
    ? globe.leader_points - globe.predicted_points
    : null;
  return (
    <span className="block text-xs text-gray-600">
      <span className="font-semibold">{ordinal(globe.predicted_rank)}</span>
      {gap !== null && <> · {gap === 0 ? "à égalité avec le leader" : "à " + gap + " pt" + (gap > 1 ? "s" : "") + " du leader"}</>}
    </span>
  );
}

function GlobesCard({ globes, total, isSelf }: { globes: GlobeScoreDetail[]; total: number; isSelf: boolean }) {
  const disciplines = [...new Set(globes.map((g) => g.discipline))];
  return (
    <div className={`${CARD} p-5`}>
      <CardHeader title="🌍 Petits globes" total={total} />
      <p className="text-xs text-gray-500 mb-3">{isSelf ? "Tes vainqueurs pronostiqués" : "Ses vainqueurs pronostiqués"}, hommes et femmes.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {disciplines.map((d) => {
          const rows = globes.filter((g) => g.discipline === d);
          return (
            <div key={d} className="rounded-xl bg-gray-50 px-4 py-3">
              <p className="text-sm font-semibold text-gray-700 mb-1">{GLOBE_ICONS[d]} {rows[0].discipline_display}</p>
              <ul className="divide-y divide-gray-200">
                {rows.map((g) => (
                  <li key={g.gender} className="flex items-center gap-3 py-2 text-sm">
                    <span className="w-4 shrink-0 text-gray-400">{GENDER_LABEL[g.gender]}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-gray-900 truncate">{g.predicted_name}</span>
                      {g.correct ? (
                        <span className="block text-xs font-semibold text-green-600">Actuellement leader</span>
                      ) : g.actual_leader_name && (
                        <>
                          <GlobeGap globe={g} />
                          <span className="block text-xs text-gray-400 truncate">Leader : {g.actual_leader_name}</span>
                        </>
                      )}
                    </span>
                    <Points value={g.points} />
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Courses ───────────────────────────────────────────────

function RaceList({ races }: { races: RaceScoreDetail[] }) {
  return (
    <ul className="divide-y divide-gray-100">
      {races.map((r) => (
        <li key={r.race_id} className="flex items-center gap-3 py-2.5 text-sm">
          <span className="min-w-0 flex-1">
            <span className={`block font-medium truncate ${r.correct ? "text-green-700" : "text-gray-900"}`}>{r.predicted_name}</span>
            {!r.correct && <span className="block text-xs text-gray-500 truncate">Vainqueur : {r.winner_name}</span>}
            <span className="block text-xs text-gray-400">
              {r.location} · {r.discipline_display} {GENDER_LABEL[r.gender] ?? r.gender} ·{" "}
              {new Date(r.date).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}
            </span>
          </span>
          {r.status === "provisoire" && <RaceStatusBadge status="provisoire" />}
          <Points value={r.points} />
        </li>
      ))}
    </ul>
  );
}

function RacesCard({ races, total, isSelf, seasonStarted }: {
  races: RaceScoreDetail[]; total: number; isSelf: boolean; seasonStarted: boolean;
}) {
  const [showMissed, setShowMissed] = useState(false);
  // Course courue mais résultats pas encore publiés : ni bonne ni ratée
  const decided = races.filter((r) => r.winner_ibu_id);
  const won = decided.filter((r) => r.correct);
  const missed = decided.filter((r) => !r.correct);

  return (
    <div className={`${CARD} p-5`}>
      <CardHeader title="🎯 Courses" total={total} />
      {decided.length === 0 ? (
        <p className="py-4 text-center text-sm text-gray-500">
          {!seasonStarted ? "📅 Reviens après les premières courses pour voir les pronos gagnants."
            : isSelf ? "Tu n'as pas encore de prono sur une course terminée."
            : "Pas encore de prono sur une course terminée."}
        </p>
      ) : (
        <>
          <div className={`rounded-xl border px-4 py-3 ${won.length > 0 ? "bg-green-100 border-green-200 text-green-900" : "bg-gray-100 border-gray-200 text-gray-600"}`}>
            <p className="flex items-baseline gap-1.5">
              <span className="text-2xl font-bold leading-none tabular-nums">
                {won.length}<span className="text-base font-semibold opacity-60">/{decided.length}</span>
              </span>
              <span className="text-sm font-medium">bon{won.length > 1 ? "s" : ""} prono{won.length > 1 ? "s" : ""}</span>
            </p>
          </div>
          {won.length > 0 && <div className="mt-2"><RaceList races={won} /></div>}
          {missed.length > 0 && (
            <>
              <button onClick={() => setShowMissed((v) => !v)} aria-expanded={showMissed} className={`mt-4 ${PILL_BUTTON}`}>
                {showMissed ? "Masquer" : "Voir"} {missed.length > 1 ? `les ${missed.length} pronos ratés` : "le prono raté"}
              </button>
              {showMissed && <div className="mt-2"><RaceList races={missed} /></div>}
            </>
          )}
        </>
      )}
    </div>
  );
}

// ── Page principale (inner) ───────────────────────────────

function DetailScoreContent() {
  const { user, loading: authLoading, currentLeague } = useAuth();
  const { selected } = useSeason();
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlUserId = searchParams.get("userId");
  // Arrivé depuis Mes Résultats : le retour y ramène
  const fromResults = searchParams.get("from") === "mes-resultats";

  const leagueId = currentLeague?.league_id;
  const clubKey = `${leagueId}-${selected.code}`;
  const [club, setClub] = useState<{ key: string; members: LeagueMember[]; ranking: PlayerPoints[]; error: string } | null>(null);
  const [result, setResult] = useState<{ key: string; data: ScoreBreakdown | null; error: string } | null>(null);
  const [comparing, setComparing] = useState(false);

  // Membres + classement du club. Sans club : mon détail seul, classé au général
  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.push("/login"); return; }
    let cancelled = false;
    if (!leagueId) {
      classement.global(selected.code)
        .catch(() => [] as PlayerPoints[])
        .then((ranking) => { if (!cancelled) setClub({ key: clubKey, members: [], ranking, error: "" }); });
      return () => { cancelled = true; };
    }
    Promise.all([
      leagues.get(leagueId, user.token),
      // Sans classement, la page reste utilisable : pas de rang ni de comparaison
      classement.league(leagueId, user.token, selected.code).catch(() => [] as PlayerPoints[]),
    ])
      .then(([l, ranking]) => { if (!cancelled) setClub({ key: clubKey, members: l.members, ranking, error: "" }); })
      .catch((e: unknown) => {
        if (!cancelled) setClub({ key: clubKey, members: [], ranking: [], error: e instanceof Error ? e.message : "Erreur de chargement" });
      });
    return () => { cancelled = true; };
  }, [user, authLoading, leagueId, clubKey, router, selected.code]);

  const loadedClub = club?.key === clubKey ? club : null;
  // Joueur affiché porté par l'URL (?userId=…, liens du classement) ; moi par défaut
  const selectedId = !loadedClub || !user ? ""
    : loadedClub.members.some((m) => m.user_id === urlUserId) ? urlUserId! : user.user_id;
  const resultKey = `${selectedId}-${selected.code}`;

  useEffect(() => {
    if (!user || !selectedId) return;
    let cancelled = false;
    score.get(selectedId, user.token, selected.code)
      .then((data) => { if (!cancelled) setResult({ key: resultKey, data, error: "" }); })
      .catch((e: unknown) => {
        if (!cancelled) setResult({ key: resultKey, data: null, error: e instanceof Error ? e.message : "Erreur de chargement" });
      });
    return () => { cancelled = true; };
  }, [user, selectedId, selected.code, resultKey]);

  if (!user) return null;

  const current = result?.key === resultKey ? result : null;
  const data = current?.data;
  const error = loadedClub?.error || current?.error;
  const isSelf = selectedId === user.user_id;

  return (
    <main className="max-w-7xl mx-auto px-4 py-8">
      {fromResults || !currentLeague
        ? <BackLink href="/mes-resultats" label="Mes Résultats" />
        : <BackLink href="/ligue/classement" label="Classement du Ski Club" />}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mt-4 mb-6">
        <h1 className="text-2xl font-bold text-gray-900">🔍 Détail des scores</h1>
        {currentLeague && (
          <span className="max-w-full truncate px-3 py-1 rounded-full border border-violet-200 bg-violet-100 text-violet-800 text-base font-semibold">
            {currentLeague.name}
          </span>
        )}
      </div>

      {!currentLeague && (
        <p className="mb-4 text-sm text-gray-500">
          ℹ️ Sans ski club, tu vois ton propre détail. Rejoins un ski club pour voir aussi celui des autres membres.
        </p>
      )}
          {loadedClub && loadedClub.members.length > 0 && (
            <PlayerPicker
              members={loadedClub.members}
              ranking={loadedClub.ranking}
              selectedId={selectedId}
              myUserId={user.user_id}
              onSelect={(id) => router.replace(
                `${PAGE}?userId=${encodeURIComponent(id)}${fromResults ? "&from=mes-resultats" : ""}`,
                { scroll: false },
              )}
            />
          )}

          {error ? (
            <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700">{error}</div>
          ) : !data || !loadedClub ? (
            <div className="space-y-4">
              {[...Array(3)].map((_, i) => <div key={i} className="h-40 bg-gray-100 rounded-2xl animate-pulse" />)}
            </div>
          ) : data.men_athletes.length === 0 && data.women_athletes.length === 0 ? (
            <div className="text-center py-16 text-gray-500">
              <p className="text-4xl mb-3">💤</p>
              <p className="text-sm">
                {isSelf ? "Tu n'as pas fait de pronos saison" : `${data.username} n'a pas fait de pronos saison`} : pas de score à détailler.
              </p>
            </div>
          ) : (
            <>
              <Summary
                data={data}
                ranking={loadedClub.ranking}
                nbMembers={currentLeague ? loadedClub.members.length : loadedClub.ranking.length}
                scope={currentLeague ? "" : " au général"}
                me={loadedClub.ranking.find((p) => p.user_id === user.user_id)}
                isSelf={isSelf}
                comparing={comparing}
                onToggleCompare={() => setComparing((v) => !v)}
              />

              <h2 className="text-lg font-semibold text-gray-700">🏔️ Pronos Saison</h2>
              <p className="text-sm text-gray-500 mb-3">📸 Projection d&apos;après les classements actuels, définitive en fin de saison.</p>
              <div className="grid gap-4 lg:grid-cols-2 items-start mb-4">
                <Top5Card title="🧔 Top 5 général Hommes" total={data.men_points} athletes={data.men_athletes} seasonStarted={data.season_started} />
                <Top5Card title="👩 Top 5 général Femmes" total={data.women_points} athletes={data.women_athletes} seasonStarted={data.season_started} />
              </div>
              {data.globes.length > 0 && <GlobesCard globes={data.globes} total={data.globe_points} isSelf={isSelf} />}

              <h2 className="text-lg font-semibold text-gray-700 mt-8">🎯 Pronos Course</h2>
              <p className="text-sm text-gray-500 mb-3">✅ Points acquis dès que les résultats de la course sont officiels.</p>
              <RacesCard key={data.user_id} races={data.races} total={data.race_points} isSelf={isSelf} seasonStarted={data.season_started} />
            </>
          )}
    </main>
  );
}

// ── Wrapper Suspense (requis pour useSearchParams en App Router) ───────────────

export default function DetailScorePage() {
  return (
    <Suspense fallback={<div className="flex justify-center items-center min-h-[60vh] text-gray-400">Chargement…</div>}>
      <DetailScoreContent />
    </Suspense>
  );
}
