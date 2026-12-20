import type { PronosticsResponse, StandingsResponse } from "@/lib/api";

/** Points d'un athlète du top 5 selon sa place réelle au général — miroir de
 * POINTS_TABLE (core/scoring/points_table.py). */
const TOP5_POINTS = [90, 75, 65, 55, 50, 45, 41, 37, 34, 31];
/** Bonus "bonne place" dans le top 5, et points d'un globe trouvé. */
const EXACT_RANK_BONUS = 50;
const GLOBE_POINTS = 50;

export const GLOBE_KEYS = ["sprint", "pursuit", "individual", "mass_start"] as const;
export type GlobeKey = (typeof GLOBE_KEYS)[number];

export function ordinal(n: number): string {
  return n === 1 ? "1er" : `${n}e`;
}

/** Classement réel d'une discipline (20 premiers), vide tant qu'aucun point
 * n'a été marqué. */
export function realRanking(st: StandingsResponse | undefined, discipline: string): string[] {
  const list = st?.disciplines.find((d) => d.discipline === discipline)?.athletes ?? [];
  return list.filter((a) => a.points > 0).map((a) => a.ibu_id);
}

/** Les places qui rapportent des points. */
export function realTop10(st: StandingsResponse | undefined, discipline: string): string[] {
  return realRanking(st, discipline).slice(0, 10);
}

/** Points d'un prono top 5 : barème de la place réelle, + bonus si c'est la
 * place pronostiquée. `realRank` null = hors classement. */
export function top5Points(predictedRank: number, realRank: number | null): number {
  if (realRank === null || realRank > TOP5_POINTS.length) return 0;
  return TOP5_POINTS[realRank - 1] + (predictedRank === realRank ? EXACT_RANK_BONUS : 0);
}

export interface Player {
  user_id: string;
  username: string;
}

export interface AthletePicks {
  ibu_id: string;
  top5: Player[][];                   // index 0 = pronostiqué 1er
  globes: Record<GlobeKey, Player[]>;
  players: Player[];                  // joueurs distincts
  nbSelections: number;               // un joueur peut le choisir plusieurs fois
}

/** Pour chaque biathlète choisi dans les pronos saison : qui l'a pris, et où.
 * Trié du plus au moins choisi. */
export function groupByAthlete(data: PronosticsResponse[]): AthletePicks[] {
  const byId = new Map<string, AthletePicks>();

  function entry(ibuId: string): AthletePicks {
    let e = byId.get(ibuId);
    if (!e) {
      e = {
        ibu_id: ibuId,
        top5: [[], [], [], [], []],
        globes: { sprint: [], pursuit: [], individual: [], mass_start: [] },
        players: [],
        nbSelections: 0,
      };
      byId.set(ibuId, e);
    }
    return e;
  }

  for (const p of data) {
    const player: Player = { user_id: p.user_id, username: p.username };
    const add = (ibuId: string, into: (e: AthletePicks) => Player[]) => {
      if (!ibuId) return;
      const e = entry(ibuId);
      into(e).push(player);
      e.nbSelections++;
      if (!e.players.some((x) => x.user_id === player.user_id)) e.players.push(player);
    };
    for (const top of [p.top5_h, p.top5_f]) {
      [top.p1, top.p2, top.p3, top.p4, top.p5].forEach((id, i) => add(id, (e) => e.top5[i]));
    }
    for (const key of GLOBE_KEYS) {
      add(p.globes[`${key}_h`], (e) => e.globes[key]);
      add(p.globes[`${key}_f`], (e) => e.globes[key]);
    }
  }

  return [...byId.values()].sort(
    (a, b) => b.players.length - a.players.length || b.nbSelections - a.nbSelections
  );
}

/** Points que chaque joueur marque grâce à ce biathlète, du plus au moins. */
export function pointsByPlayer(
  picks: AthletePicks, standings: StandingsResponse,
): (Player & { points: number })[] {
  const rank = realRanking(standings, "general").indexOf(picks.ibu_id) + 1 || null;
  const totals = new Map(picks.players.map((p) => [p.user_id, 0]));
  const add = (p: Player, pts: number) => totals.set(p.user_id, (totals.get(p.user_id) ?? 0) + pts);

  picks.top5.forEach((players, i) => players.forEach((p) => add(p, top5Points(i + 1, rank))));
  for (const key of GLOBE_KEYS) {
    if (realRanking(standings, key)[0] === picks.ibu_id) picks.globes[key].forEach((p) => add(p, GLOBE_POINTS));
  }

  return picks.players
    .map((p) => ({ ...p, points: totals.get(p.user_id) ?? 0 }))
    .sort((a, b) => b.points - a.points || a.username.localeCompare(b.username));
}

export { GLOBE_POINTS };
