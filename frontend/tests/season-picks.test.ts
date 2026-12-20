import { describe, it, expect } from "vitest";
import { groupByAthlete, pointsByPlayer, realTop10, top5Points } from "@/lib/seasonPicks";
import type { PronosticsResponse, StandingsResponse } from "@/lib/api";

function prono(user: string, men: string[], sprintH = ""): PronosticsResponse {
  const top = (ids: string[]) => ({ p1: ids[0] ?? "", p2: ids[1] ?? "", p3: ids[2] ?? "", p4: ids[3] ?? "", p5: ids[4] ?? "" });
  return {
    user_id: user, username: user, top5_h: top(men), top5_f: top([]),
    globes: {
      sprint_h: sprintH, sprint_f: "", pursuit_h: "", pursuit_f: "",
      individual_h: "", individual_f: "", mass_start_h: "", mass_start_f: "",
    },
  };
}

function ranking(discipline: string, ids: string[], points = 100) {
  return {
    discipline, discipline_display: discipline,
    athletes: ids.map((id, i) => ({ rank: i + 1, ibu_id: id, name: id, nation: "", flag: "", points })),
  };
}

const standings = (...disciplines: ReturnType<typeof ranking>[]): StandingsResponse =>
  ({ gender: "Men", season_code: "2627", disciplines });

describe("top5Points (même barème que core/scoring)", () => {
  it("place réelle, avec bonus de 50 si bien placé", () => {
    expect(top5Points(1, 1)).toBe(140);
    expect(top5Points(1, 2)).toBe(75);
    expect(top5Points(3, 10)).toBe(31);
  });
  it("rien au-delà du top 10 ou hors classement", () => {
    expect(top5Points(1, 11)).toBe(0);
    expect(top5Points(1, null)).toBe(0);
  });
});

describe("groupByAthlete", () => {
  it("compte les joueurs distincts et trie du plus au moins choisi", () => {
    const [first, second] = groupByAthlete([prono("a", ["X", "Y"], "X"), prono("b", ["Z", "X"])]);
    expect(first.ibu_id).toBe("X");
    expect(first.players.map((p) => p.user_id)).toEqual(["a", "b"]);
    expect(first.nbSelections).toBe(3);
    expect(first.top5[0].map((p) => p.user_id)).toEqual(["a"]);
    expect(first.top5[1].map((p) => p.user_id)).toEqual(["b"]);
    expect(second.players).toHaveLength(1);
  });
  it("ignore les pronos vides", () => {
    expect(groupByAthlete([prono("a", [])])).toEqual([]);
  });
});

describe("pointsByPlayer", () => {
  it("additionne top 5 et globe, du plus au moins", () => {
    const [x] = groupByAthlete([prono("b", ["Y", "X"]), prono("a", ["X"], "X")]);
    const pts = pointsByPlayer(x, standings(ranking("general", ["X", "Y"]), ranking("sprint", ["X"])));
    expect(pts.map((p) => [p.user_id, p.points])).toEqual([["a", 190], ["b", 90]]);
  });
});

describe("realTop10", () => {
  it("vide tant que personne n'a marqué", () => {
    expect(realTop10(standings(ranking("general", ["X"], 0)), "general")).toEqual([]);
    expect(realTop10(undefined, "general")).toEqual([]);
  });
});
