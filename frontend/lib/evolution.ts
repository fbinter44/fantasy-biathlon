import type { PlayerPoints, VenueEvolution } from "@/lib/api";

/** Situation d'un joueur à la fin d'un week-end. */
export interface EvoStep {
  points: number;
  rank: number;               // rang dans le club
  gain: number | null;        // points pris ce week-end (null : pas de week-end précédent)
  rankChange: number | null;  // places gagnées (> 0) ou perdues (< 0)
  parts: { label: string; value: number }[]; // détail du gain, sans les zéros
}

export interface EvoPlayer {
  user_id: string;
  username: string;
  steps: (EvoStep | null)[]; // un par week-end, null si absent du classement
}

export interface Evolution {
  venues: string[];
  players: EvoPlayer[]; // dans l'ordre du dernier classement
}

const PARTS: { label: string; key: "men_points" | "women_points" | "globe_points" | "race_points" }[] = [
  { label: "Top 5 H",       key: "men_points" },
  { label: "Top 5 F",       key: "women_points" },
  { label: "Petits globes", key: "globe_points" },
  { label: "Courses",       key: "race_points" },
];

/** Évolution week-end par week-end, réduite aux membres du club et avec les
 * rangs recalculés entre eux. `memberIds` null = tous les joueurs. */
export function buildEvolution(evolution: VenueEvolution[], memberIds: Set<string> | null): Evolution {
  const players = new Map<string, EvoPlayer>();
  let previous = new Map<string, { player: PlayerPoints; rank: number }>();

  evolution.forEach((venue, i) => {
    const current = new Map<string, { player: PlayerPoints; rank: number }>();
    venue.players
      .filter((p) => !memberIds || memberIds.has(p.user_id))
      .sort((a, b) => b.total_points - a.total_points)
      .forEach((p, index) => current.set(p.user_id, { player: p, rank: index + 1 }));

    for (const [id, { player, rank }] of current) {
      const prev = previous.get(id);
      const entry = players.get(id) ?? { user_id: id, username: player.username, steps: evolution.map(() => null) };
      entry.steps[i] = {
        points: player.total_points,
        rank,
        gain: prev ? player.total_points - prev.player.total_points : null,
        rankChange: prev ? prev.rank - rank : null,
        parts: prev
          ? PARTS.map(({ label, key }) => ({ label, value: player[key] - prev.player[key] })).filter((x) => x.value !== 0)
          : [],
      };
      players.set(id, entry);
    }
    previous = current;
  });

  const last = evolution.length - 1;
  const lastRank = (p: EvoPlayer) => p.steps[last]?.rank ?? Infinity;
  return {
    venues: evolution.map((v) => v.name),
    players: [...players.values()].sort((a, b) => lastRank(a) - lastRank(b)),
  };
}

/** Écarte des étiquettes verticales trop proches : positions voulues (px) →
 * positions espacées d'au moins `gap`, dans [0, height], sans changer l'ordre. */
export function spreadLabels(positions: number[], gap: number, height: number): number[] {
  const order = positions.map((_, i) => i).sort((a, b) => positions[a] - positions[b]);
  const result = [...positions];
  // Vers le bas, puis on remonte ce qui dépasse
  for (let k = 1; k < order.length; k++) {
    result[order[k]] = Math.max(result[order[k]], result[order[k - 1]] + gap);
  }
  for (let k = order.length - 1, limit = height; k >= 0; k--, limit -= gap) {
    limit = Math.min(limit, result[order[k]]);
    result[order[k]] = limit;
  }
  return result;
}

export interface Highlight {
  names: string[]; // plusieurs en cas d'égalité
  value: number;
}

/** Faits marquants du dernier week-end (null : rien à signaler). */
export function weekendHighlights({ venues, players }: Evolution): {
  bestGain: Highlight | null; bestClimb: Highlight | null; worstFall: Highlight | null;
} {
  const last = venues.length - 1;
  function best(valueOf: (s: EvoStep) => number | null): Highlight | null {
    let top: Highlight | null = null;
    for (const p of players) {
      const step = p.steps[last];
      const value = step ? valueOf(step) : null;
      if (value === null || value <= 0) continue;
      if (!top || value > top.value) top = { names: [p.username], value };
      else if (value === top.value) top.names.push(p.username);
    }
    return top;
  }
  return {
    bestGain: best((s) => s.gain),
    bestClimb: best((s) => s.rankChange),
    worstFall: best((s) => (s.rankChange === null ? null : -s.rankChange)),
  };
}
