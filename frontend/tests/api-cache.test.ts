import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { athletes, leagues, calendar, invalidateApiCache } from "@/lib/api";

// ─── Cache mémoire des lectures (lib/api.ts) ─────────────────────────────────

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("cache des lectures API", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    invalidateApiCache();
    fetchMock = vi.fn(async () => jsonResponse([]));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("réutilise une réponse déjà chargée", async () => {
    await athletes.list("M", "2627");
    await athletes.list("M", "2627");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("fusionne deux appels identiques simultanés", async () => {
    await Promise.all([calendar.status("tok", "2627"), calendar.status("tok", "2627")]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("distingue les paramètres de l'appel", async () => {
    await athletes.list("M", "2627");
    await athletes.list("W", "2627");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("la liste complète des athlètes réutilise les listes H et F", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      jsonResponse([{ ibu_id: url.includes("gender=M") ? "H1" : "F1" }]));
    await athletes.list("M", "2627");
    await athletes.list("W", "2627");
    const all = await athletes.list(undefined, "2627");
    expect(all.map((a) => a.ibu_id)).toEqual(["H1", "F1"]);
    expect(fetchMock).toHaveBeenCalledTimes(2); // pas de 3e téléchargement
  });

  it("ne partage pas les données entre deux comptes", async () => {
    await leagues.mine("token-alice");
    await leagues.mine("token-bob");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("recharge après expiration", async () => {
    vi.useFakeTimers();
    await calendar.status("tok", "2627");
    vi.advanceTimersByTime(61_000); // durée de vie du statut : 1 min
    await calendar.status("tok", "2627");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("ne garde pas une erreur en cache", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: "boom" }, 500));
    await expect(leagues.mine("tok")).rejects.toThrow("boom");
    await leagues.mine("tok");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejoindre un club invalide la liste des clubs", async () => {
    await leagues.mine("tok");
    fetchMock.mockResolvedValueOnce(jsonResponse({ league_id: "x", name: "X", owner_id: "o", invite_code: "C", members: [] }));
    await leagues.join("CODE", "tok");
    await leagues.mine("tok");
    expect(fetchMock).toHaveBeenCalledTimes(3); // mine, join, mine (rechargé)
  });

  it("invalidateApiCache() sans argument vide tout", async () => {
    await athletes.list("M", "2627");
    invalidateApiCache();
    await athletes.list("M", "2627");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
