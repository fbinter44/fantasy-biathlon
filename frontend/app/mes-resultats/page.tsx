"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import { useSeason } from "@/context/SeasonContext";
import { classement, leagues, PlayerPoints } from "@/lib/api";
import SeasonGuard from "@/components/SeasonGuard";
import ScoreExplainer from "@/components/ScoreExplainer";
import DataStatusBanner from "@/components/DataStatusBanner";
import { SCORE_HINTS, ScoreCategory } from "@/lib/scoreHints";

interface LeagueRank {
  league_id: string;
  name: string;
  rank: number;
  total: number;     // joueurs classés (ayant des pronos saison)
  unranked: number;  // membres sans pronos saison
}

const EDGE_SIZE = 3;      // nb de joueurs affichés en haut / en bas
const NEIGHBOR_SIZE = 1;  // nb de voisins affichés autour de mon rang

/** 1 → "1er", 2 → "2e"… */
function ordinal(n: number): string {
  return n === 1 ? "1er" : `${n}e`;
}

// Sous-totaux affichés sous le score total
const SUB_SCORES: { key: "men_points" | "women_points" | "globe_points" | "race_points"; icon: string; label: string; category: ScoreCategory }[] = [
  { key: "men_points",   icon: "🧔", label: "Hommes",  category: "men" },
  { key: "women_points", icon: "👩", label: "Femmes",  category: "women" },
  { key: "globe_points", icon: "🌍", label: "Globes",  category: "globes" },
  { key: "race_points",  icon: "🎯", label: "Courses", category: "races" },
];

// Podium dans un ski club : médaille seulement (fonds teintés or/bronze trop proches)
const MEDALS: Record<number, string> = { 1: "🥇", 2: "🥈", 3: "🥉" };

// Colonnes "Rang" et "Joueur" figées quand le tableau défile (mobile). Largeur
// de "Rang" fixe, car "Joueur" se cale dessus (left-14). Fond opaque obligatoire :
// les autres colonnes passent dessous.
const STICKY_RANK = "sticky left-0 z-10 w-14 min-w-14 max-w-14 pl-3 pr-1";
const STICKY_PLAYER = "sticky left-14 z-10 px-2 shadow-[1px_0_0_var(--color-gray-200)] sm:shadow-none";

const PILL_BUTTON =
  "rounded-full border border-gray-200 bg-white px-3.5 py-1.5 text-sm font-medium text-gray-600 shadow-sm transition-colors hover:border-gray-300 hover:bg-gray-50 hover:text-gray-900";

type SortKey = "total_points" | "men_points" | "women_points" | "globe_points" | "race_points";

const COLUMNS: { key: SortKey; label: string; category: ScoreCategory }[] = [
  { key: "total_points", label: "Total",   category: "total" },
  { key: "men_points",   label: "Hommes",  category: "men" },
  { key: "women_points", label: "Femmes",  category: "women" },
  { key: "globe_points", label: "Globes",  category: "globes" },
  { key: "race_points",  label: "Courses", category: "races" },
];

export default function MesResultatsPage() {
  const { user, loading: authLoading, selectLeague } = useAuth();
  const { selected } = useSeason();
  const router = useRouter();

  const [myLeagueRanks, setMyLeagueRanks] = useState<LeagueRank[]>([]);
  const [myLeagueCount, setMyLeagueCount] = useState(0); // nb réel de ski clubs, avant filtrage par score
  const [globalRanking, setGlobalRanking] = useState<PlayerPoints[]>([]);
  const [loading, setLoading] = useState(true);
  const [showFullRanking, setShowFullRanking] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>("total_points");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  function toggleSort(key: SortKey) {
    if (key === sortKey) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  }

  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.push("/login"); return; }

    async function load() {
      try {
        const [myLeagues, global] = await Promise.all([
          leagues.mineDetails(user!.token),
          classement.global(selected.code),
        ]);
        setGlobalRanking(global);
        setMyLeagueCount(myLeagues.length);

        // Le classement d'un club = le classement global réduit à ses membres
        // (les points ne dépendent pas du club) : calculé ici, sans un appel
        // par club (~3s chacun auparavant).
        const perLeague = myLeagues.map((lg): LeagueRank | null => {
          const memberIds = new Set(lg.members.map((m) => m.user_id));
          const ranked = global.filter((p) => memberIds.has(p.user_id));
          const myIdx = ranked.findIndex((p) => p.user_id === user!.user_id);
          return myIdx === -1 ? null : {
            league_id: lg.league_id, name: lg.name, rank: myIdx + 1, total: ranked.length,
            unranked: lg.members.length - ranked.length, // membres sans pronos saison, donc pas classés
          };
        });
        setMyLeagueRanks(perLeague.filter((r): r is LeagueRank => r !== null));
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [user, authLoading, router, selected.code]);

  const myGlobal = globalRanking.find((p) => p.user_id === user?.user_id);

  if (loading) return (
    <div className="flex justify-center items-center min-h-[60vh] text-gray-400">Chargement...</div>
  );

  // Fenêtre autour de mon rang : premiers · … · voisins · … · derniers.
  // On construit l'ensemble des indices à afficher (bords + voisinage), puis on
  // insère un "gap" à chaque rupture de continuité — gère nativement les listes
  // courtes et les chevauchements (ligue de 5 joueurs, moi dans le top 3, etc.).
  let windowRows: (PlayerPoints | "gap")[] = globalRanking;
  if (myGlobal) {
    const myIdx = myGlobal.rank - 1;
    const included = new Set<number>();
    for (let i = 0; i < EDGE_SIZE; i++) included.add(i);
    for (let i = globalRanking.length - EDGE_SIZE; i < globalRanking.length; i++) included.add(i);
    for (let i = myIdx - NEIGHBOR_SIZE; i <= myIdx + NEIGHBOR_SIZE; i++) included.add(i);

    const indices = [...included]
      .filter((i) => i >= 0 && i < globalRanking.length)
      .sort((a, b) => a - b);

    windowRows = [];
    let prev = -1;
    for (const i of indices) {
      if (prev !== -1 && i > prev + 1) windowRows.push("gap");
      windowRows.push(globalRanking[i]);
      prev = i;
    }
  }

  const isTruncated = globalRanking.length > windowRows.filter((r) => r !== "gap").length;

  const sortedFullRanking = [...globalRanking].sort(
    (a, b) => (a[sortKey] - b[sortKey]) * (sortDir === "asc" ? 1 : -1)
  );

  // Le mode compact (premiers · … · voisins · … · derniers) n'a de sens que
  // trié par total décroissant (l'ordre dans lequel `rank` a été calculé) —
  // dès qu'on change de tri, on bascule sur le tableau complet.
  const isDefaultSort = sortKey === "total_points" && sortDir === "desc";
  const showFullTable = showFullRanking || !isDefaultSort;
  const rows: (PlayerPoints | "gap")[] = showFullTable ? sortedFullRanking : windowRows;

  function resetToCompact() {
    setShowFullRanking(false);
    setSortKey("total_points");
    setSortDir("desc");
  }

  return (
    <SeasonGuard>
      <main className="max-w-4xl mx-auto px-4 py-8">
        <h1 className="text-2xl font-bold text-gray-900 mb-6">📊 Mes Résultats</h1>

        {/* ── Mon score (en tête : c'est ce qu'on vient voir) ── */}
        {myGlobal ? (
          <section className="rounded-2xl border border-blue-200 bg-blue-50 p-5 mb-6 shadow-sm">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div title={SCORE_HINTS.total.hint}>
                <p className="text-xs font-medium uppercase tracking-wide text-blue-900/60">
                  Mon score · Saison {selected.label}
                </p>
                <p className="text-4xl font-extrabold text-blue-700 leading-tight">
                  {myGlobal.total_points} <span className="text-lg font-semibold">pts</span>
                </p>
                <p className="text-xs text-blue-900/60">{SCORE_HINTS.total.icon} projection</p>
              </div>
              <div className="text-right">
                <p className="text-xs font-medium uppercase tracking-wide text-blue-900/60">Classement général</p>
                <p className="text-3xl font-bold text-gray-900 leading-tight">
                  {ordinal(myGlobal.rank)} <span className="text-base font-medium text-gray-500">/ {globalRanking.length}</span>
                </p>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2">
              {SUB_SCORES.map((s) => (
                <div key={s.key} title={SCORE_HINTS[s.category].hint} className="rounded-xl bg-white px-3 py-2 cursor-help">
                  <p className="text-xs text-gray-500">{s.icon} {s.label}</p>
                  <p className="text-lg font-bold text-gray-900">
                    {myGlobal[s.key]}{" "}
                    <span className="text-[11px] font-normal text-gray-400">
                      {SCORE_HINTS[s.category].icon} {s.category === "races" ? "acquis" : "projection"}
                    </span>
                  </p>
                </div>
              ))}
            </div>

            {user && (
              <Link
                href={"/ligue/classement/detail?userId=" + encodeURIComponent(user.user_id) + "&from=mes-resultats"}
                className={"mt-4 inline-flex items-center gap-1.5 " + PILL_BUTTON}
              >
                🔍 Voir le détail de mes points
              </Link>
            )}

            <ScoreExplainer className="mt-4 bg-white/70" />
          </section>
        ) : (
          <div className="rounded-2xl border border-gray-200 bg-white p-5 mb-6 text-sm text-gray-400">
            {myLeagueCount === 0
              ? "Tu n'es dans aucun ski club pour l'instant."
              : "📝 Remplis tes pronos pour voir ton score et ton classement."}
          </div>
        )}
        <DataStatusBanner token={user?.token} season={selected.code} />

        {/* ── Mes ski clubs : grille compacte, triée par rang ── */}
        {myGlobal && myLeagueRanks.length > 0 && (
          <section className="mb-6">
            <h2 className="font-semibold text-gray-800 mb-3">🏔️ Mes ski clubs</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {[...myLeagueRanks]
                .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))
                .map((lg) => {
                  const medal = MEDALS[lg.rank];
                  return (
                    <button
                      key={lg.league_id}
                      onClick={() => {
                        // Entre dans ce ski club puis ouvre son classement
                        selectLeague({ league_id: lg.league_id, name: lg.name });
                        router.push("/ligue/classement");
                      }}
                      className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-left transition-all hover:-translate-y-0.5 hover:border-gray-300 hover:shadow-md"
                    >
                      <span className="w-8 shrink-0 text-center text-2xl leading-none">
                        {medal ?? <span className="text-sm font-bold text-gray-400">{ordinal(lg.rank)}</span>}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-gray-800">{lg.name}</span>
                        <span className="block text-xs text-gray-500">
                          {ordinal(lg.rank)} sur {lg.total}
                          {lg.unranked > 0 && (
                            <span className="text-gray-400"> · {lg.unranked} sans pronos</span>
                          )}
                        </span>
                      </span>
                    </button>
                  );
                })}
            </div>
          </section>
        )}

        {/* Classement général, indépendant des ski clubs */}
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5">
          {/* En-tête : titre + mon rang + bascule compact / complet */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2">
              <h2 className="font-semibold text-gray-800">🌍 Classement général</h2>
              {myGlobal && (
                <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700">
                  {ordinal(myGlobal.rank)} sur {globalRanking.length}
                </span>
              )}
            </div>
            {myGlobal && isTruncated && !showFullTable && (
              <button onClick={() => setShowFullRanking(true)} className={PILL_BUTTON}>
                Voir le classement complet
              </button>
            )}
            {myGlobal && showFullTable && (
              <button onClick={resetToCompact} className={PILL_BUTTON}>
                Réduire
              </button>
            )}
          </div>

          {myLeagueCount === 0 ? (
            <p className="text-sm text-gray-400">Tu n&apos;es dans aucun ski club pour l&apos;instant.</p>
          ) : !myGlobal ? (
            <p className="text-sm text-gray-400">📝 Remplis tes pronos pour voir ton classement.</p>
          ) : (
          <div className="overflow-x-auto -mx-2">
            <table className="w-full text-sm tabular-nums">
              <thead>
                {/* Bandeau d'étiquettes : fond gris clair arrondi, libellés en petites capitales */}
                <tr className="text-[11px] uppercase tracking-wide text-gray-500">
                  <th className={`${STICKY_RANK} bg-gray-50 rounded-l-lg py-2.5 text-left font-semibold`}>Rang</th>
                  <th className={`${STICKY_PLAYER} bg-gray-50 py-2.5 text-left font-semibold`}>Joueur</th>
                  {COLUMNS.map((col, ci) => {
                    const active = sortKey === col.key;
                    return (
                      <th
                        key={col.key}
                        className={`bg-gray-50 py-1.5 px-1 text-right font-semibold ${ci === COLUMNS.length - 1 ? "rounded-r-lg pr-2" : ""}`}
                      >
                        <button
                          onClick={() => toggleSort(col.key)}
                          title={SCORE_HINTS[col.category].hint}
                          className={`ml-auto inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 uppercase tracking-wide transition-colors ${
                            active ? "bg-blue-600 text-white shadow-sm" : "hover:bg-gray-200/70 hover:text-gray-700"
                          }`}
                        >
                          <span className={active ? "" : "opacity-70"}>{SCORE_HINTS[col.category].icon}</span>
                          {col.label}
                          {active && <span className="text-[9px]">{sortDir === "desc" ? "▼" : "▲"}</span>}
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => {
                  if (row === "gap") {
                    return (
                      <tr key={`gap-${i}`} className="border-t border-gray-100">
                        <td className={`${STICKY_RANK} bg-white py-1.5 text-gray-300`}>···</td>
                        <td className={`${STICKY_PLAYER} bg-white py-1.5 text-gray-300`}>···</td>
                        {COLUMNS.map((col) => (
                          <td key={col.key} className="py-1.5 px-2 text-right text-gray-300">···</td>
                        ))}
                      </tr>
                    );
                  }
                  const isMe = row.user_id === user?.user_id;
                  const displayRank = showFullTable ? i + 1 : row.rank;
                  // Médailles seulement dans l'ordre "Total" (le vrai classement)
                  const medal = isDefaultSort ? MEDALS[row.rank] : undefined;
                  return (
                    <tr
                      key={row.user_id}
                      className={`group border-t border-gray-100 ${
                        isMe ? "bg-blue-50" : "hover:bg-gray-50"
                      }`}
                    >
                      <td className={`${STICKY_RANK} py-2 text-gray-400 ${isMe ? "bg-blue-50 shadow-[inset_3px_0_0_var(--color-blue-500)]" : "bg-white group-hover:bg-gray-50"}`}>
                        {medal ? <span className="text-base leading-none">{medal}</span> : displayRank}
                      </td>
                      <td className={`${STICKY_PLAYER} py-2 ${isMe ? "bg-blue-50 font-semibold text-blue-800" : "bg-white group-hover:bg-gray-50 text-gray-700"}`}>
                        <span className="flex items-center gap-1.5 max-w-32 sm:max-w-none">
                          <span className="truncate">{row.username}</span>
                          {isMe && <span className="shrink-0 rounded-full bg-blue-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">toi</span>}
                        </span>
                      </td>
                      {COLUMNS.map((col) => (
                        <td
                          key={col.key}
                          className={`py-2 px-2 text-right ${
                            col.key === "total_points" ? "font-bold text-gray-900" : "text-gray-600"
                          } ${sortKey === col.key && col.key !== "total_points" ? "font-semibold text-gray-900" : ""}`}
                        >
                          {row[col.key]}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          )}
        </div>
      </main>
    </SeasonGuard>
  );
}
