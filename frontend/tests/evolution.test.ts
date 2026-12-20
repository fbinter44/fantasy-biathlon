import { describe, it, expect } from "vitest";
import { buildEvolution, spreadLabels, weekendHighlights } from "@/lib/evolution";
import type { VenueEvolution } from "@/lib/api";

const player = (id: string, men: number, races = 0) => ({
  user_id: id, username: id.toUpperCase(), total_points: men + races,
  men_points: men, women_points: 0, globe_points: 0, race_points: races, rank: 1,
});

const venue = (index: number, name: string, players: ReturnType<typeof player>[]): VenueEvolution => ({
  index, name, start_date: "2026-11-28", end_date: "2026-11-30", players,
});

const EVO = [
  venue(1, "Kontiolahti", [player("x", 999), player("a", 300), player("b", 200), player("c", 100)]),
  venue(2, "Hochfilzen", [player("x", 999), player("a", 290), player("b", 210), player("c", 300, 10)]),
];
const MEMBERS = new Set(["a", "b", "c"]);

describe("buildEvolution", () => {
  it("garde les membres et recalcule les rangs entre eux", () => {
    const { venues, players } = buildEvolution(EVO, MEMBERS);
    expect(venues).toEqual(["Kontiolahti", "Hochfilzen"]);
    expect(players.map((p) => p.user_id)).toEqual(["c", "a", "b"]);
    expect(players[0].steps.map((s) => s?.rank)).toEqual([3, 1]);
  });

  it("calcule le gain, les places gagnées et le détail sans les zéros", () => {
    const c = buildEvolution(EVO, MEMBERS).players[0];
    expect(c.steps[0]).toMatchObject({ gain: null, rankChange: null, parts: [] });
    expect(c.steps[1]).toMatchObject({
      gain: 210, rankChange: 2,
      parts: [{ label: "Top 5 H", value: 200 }, { label: "Courses", value: 10 }],
    });
  });

  it("laisse un trou pour un joueur absent d'un week-end", () => {
    const { players } = buildEvolution([venue(1, "A", [player("a", 1)]), venue(2, "B", [player("a", 2), player("b", 1)])], null);
    expect(players[1].steps[0]).toBeNull();
    expect(players[1].steps[1]?.gain).toBeNull();
  });

  it("ne modifie pas les données reçues (partagées par le cache)", () => {
    const data = [venue(1, "A", [player("a", 1), player("b", 5)])];
    buildEvolution(data, null);
    expect(data[0].players.map((p) => p.user_id)).toEqual(["a", "b"]);
  });
});

describe("weekendHighlights", () => {
  it("meilleur gain, plus belle remontée, plus grosse chute avec ex æquo", () => {
    expect(weekendHighlights(buildEvolution(EVO, MEMBERS))).toEqual({
      bestGain: { names: ["C"], value: 210 },
      bestClimb: { names: ["C"], value: 2 },
      worstFall: { names: ["A", "B"], value: 1 },
    });
  });

  it("rien à signaler après un seul week-end, ou sans données", () => {
    const none = { bestGain: null, bestClimb: null, worstFall: null };
    expect(weekendHighlights(buildEvolution(EVO.slice(0, 1), MEMBERS))).toEqual(none);
    expect(weekendHighlights(buildEvolution([], null))).toEqual(none);
  });
});

describe("spreadLabels", () => {
  it("ne touche pas des étiquettes déjà espacées", () => {
    expect(spreadLabels([0, 50, 100], 14, 100)).toEqual([0, 50, 100]);
  });
  it("écarte les étiquettes trop proches, quel que soit l'ordre reçu", () => {
    expect(spreadLabels([22, 20, 24], 10, 100)).toEqual([30, 20, 40]);
  });
  it("remonte ce qui dépasserait en bas", () => {
    expect(spreadLabels([98, 100], 10, 100)).toEqual([90, 100]);
  });
});
