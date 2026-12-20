"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useSeason } from "@/context/SeasonContext";
import Link from "next/link";
import { calendar, racePronostics, VenueInfo, RaceInfo, RaceResult } from "@/lib/api";
import Flag from "@/components/Flag";
import RaceStatusBadge from "@/components/RaceStatusBadge";

// ── Helpers ──────────────────────────────────────────────

const DISCIPLINE_COLORS: Record<string, string> = {
  sprint:     "bg-blue-100 text-blue-700",
  pursuit:    "bg-green-100 text-green-700",
  individual: "bg-orange-100 text-orange-700",
  mass_start: "bg-purple-100 text-purple-700",
};

const GENDER_LABEL: Record<string, string> = {
  Men:   "H",
  Women: "F",
};

const GENDER_COLORS: Record<string, string> = {
  Men:   "bg-sky-50 text-sky-600",
  Women: "bg-pink-50 text-pink-600",
};

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("fr-FR", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (d.getHours() === 0 && d.getMinutes() === 0) return "";
  return d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

function formatDateRange(start: string, end: string): string {
  const s = new Date(start);
  const e = new Date(end);
  const opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" };
  if (start === end) return s.toLocaleDateString("fr-FR", opts);
  if (s.getMonth() === e.getMonth())
    return `${s.getDate()}–${e.toLocaleDateString("fr-FR", opts)}`;
  return `${s.toLocaleDateString("fr-FR", { day: "numeric", month: "long" })} – ${e.toLocaleDateString("fr-FR", opts)}`;
}

// ── Composant résultats ───────────────────────────────────

/** Fautes au tir : total (vert si sans-faute) puis détail par passage. */
function Shooting({ result }: { result: RaceResult }) {
  if (!result.shootings) return <span className="text-gray-300">–</span>;
  return (
    <span className="whitespace-nowrap tabular-nums">
      {result.shooting_total && (
        <span className={`font-semibold ${result.shooting_total === "0" ? "text-green-600" : "text-gray-700"}`}>
          {result.shooting_total}
        </span>
      )}
      <span className="ml-1.5 text-xs text-gray-400">({result.shootings})</span>
    </span>
  );
}

function ResultsTable({
  results,
  predictedIbuId,
  provisional,
}: {
  results: RaceResult[];
  predictedIbuId: string;
  provisional: boolean;
}) {
  if (results.length === 0)
    return <p className="text-sm text-gray-400 py-3 text-center">Aucun résultat disponible.</p>;

  const winner = results.find((r) => String(r.rank) === "1")?.ibu_id;
  const correct = !!predictedIbuId && predictedIbuId === winner;
  const myPick = predictedIbuId ? results.find((r) => r.ibu_id === predictedIbuId) : undefined;

  return (
    <div className="overflow-x-auto mt-1">
      {provisional && (
        <p className="text-xs mb-2 px-3 py-2 rounded-lg bg-amber-50 text-amber-800 border border-amber-100">
          ⏳ <strong>Résultats provisoires</strong> : ils peuvent encore changer (réclamations, jury) jusqu&apos;à leur homologation officielle par l&apos;IBU.
        </p>
      )}

      {/* Bilan de mon prono, en une ligne */}
      {!predictedIbuId ? (
        <p className="text-xs mb-2 px-3 py-2 rounded-lg border border-dashed border-gray-200 text-gray-400">
          Tu n&apos;avais pas fait de prono pour cette course.
        </p>
      ) : correct ? (
        <p className="text-sm mb-2 px-3 py-2 rounded-lg bg-green-50 border border-green-200 text-green-800 font-medium">
          🎉 Bon prono ! <span className="font-bold">+10 pts</span>{provisional && " (provisoire)"}
        </p>
      ) : (
        <p className="text-sm mb-2 px-3 py-2 rounded-lg bg-gray-50 border border-gray-200 text-gray-600">
          🎯 Ton prono :{" "}
          <span className="font-semibold text-gray-800">{myPick?.name ?? "hors classement"}</span>
          {myPick && <> · {myPick.rank}e</>}
          <span className="text-gray-400"> · 0 pt</span>
        </p>
      )}
      <table className="w-full text-sm">
        <thead>
          <tr className="text-xs text-gray-400 border-b border-gray-100">
            <th className="text-right pr-3 py-2 font-medium w-10">Rang</th>
            <th className="text-left py-2 font-medium">Athlète</th>
            <th className="hidden sm:table-cell text-left pl-3 py-2 font-medium" title="Total des fautes (fautes à chaque tir)">Tir</th>
            <th className="text-right pl-3 py-2 font-medium" title="Temps du vainqueur, puis écart avec lui">Écart</th>
            <th className="text-right pl-3 py-2 font-medium sm:w-16">Points</th>
          </tr>
        </thead>
        <tbody>
          {results.map((r) => {
            const isPredicted = predictedIbuId && r.ibu_id === predictedIbuId;
            return (
              <tr
                key={r.ibu_id} // pas r.rank : deux athlètes ex aequo partagent le même rang
                className={`border-b border-gray-50 transition-colors ${
                  isPredicted
                    ? "bg-yellow-50 hover:bg-yellow-100"
                    : "hover:bg-gray-50"
                }`}
              >
                <td className="text-right pr-3 py-1.5 text-gray-400 font-mono text-xs">
                  {r.rank}
                </td>
                <td className="py-1.5">
                  <span className="inline-flex items-center gap-2">
                    <Flag nation={r.nation} />
                    <span className={isPredicted ? "font-semibold text-yellow-800" : "text-gray-800"}>
                      {r.name}
                    </span>
                    {isPredicted && (
                      <span className="text-xs text-yellow-600 whitespace-nowrap">
                        ★<span className="hidden sm:inline"> ton pronostic</span>
                      </span>
                    )}
                  </span>
                  {/* Mobile : le tir passe sous le nom, faute de place pour une colonne */}
                  {r.shootings && (
                    <span className="sm:hidden block text-xs text-gray-400">Tir : <Shooting result={r} /></span>
                  )}
                </td>
                <td className="hidden sm:table-cell pl-3 py-1.5"><Shooting result={r} /></td>
                <td className="text-right pl-3 py-1.5 whitespace-nowrap tabular-nums text-gray-600">
                  {(String(r.rank) === "1" ? r.total_time : r.behind) ?? "–"}
                </td>
                <td className="text-right pl-3 py-1.5 font-medium text-gray-700">
                  {r.points > 0 ? r.points : "–"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ── Bilan du prono sur la ligne repliée ───────────────────

/** Pastille "+10 pts" / "Raté" / "Pas de prono", dès que le vainqueur est connu. */
function PronoOutcome({ race, predictedIbuId }: { race: RaceInfo; predictedIbuId: string }) {
  if (!race.winner_ibu_id) return null;
  const base = "text-xs font-medium px-2 py-0.5 rounded-full whitespace-nowrap";
  if (!predictedIbuId) {
    return <span className={`${base} border border-dashed border-gray-200 text-gray-400`}>Pas de prono</span>;
  }
  if (predictedIbuId === race.winner_ibu_id) {
    return <span className={`${base} bg-green-100 text-green-700`}>🎉 +10 pts</span>;
  }
  return <span className={`${base} bg-gray-100 text-gray-500`}>Raté</span>;
}

// ── Composant ligne de course ─────────────────────────────

function RaceRow({
  race,
  token,
  season,
  predictedIbuId,
}: {
  race: RaceInfo;
  token: string;
  season: string;
  predictedIbuId: string;
}) {
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<RaceResult[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function toggle() {
    if (!open && results === null) {
      setLoading(true);
      setError("");
      try {
        const data = await calendar.results(race.race_id, token, season);
        setResults(data);
      } catch (e: unknown) {
        setError(e instanceof Error ? e.message : "Erreur de chargement");
      } finally {
        setLoading(false);
      }
    }
    setOpen((v) => !v);
  }

  const disciplineColor = DISCIPLINE_COLORS[race.discipline] ?? "bg-gray-100 text-gray-600";
  const genderColor = GENDER_COLORS[race.gender] ?? "bg-gray-100 text-gray-500";

  return (
    <div className="border-b border-gray-50 last:border-0">
      <div className="flex items-center gap-2 sm:gap-3 py-2.5 sm:px-1">
        {/* Date + heure */}
        <div className="flex flex-col w-20 sm:w-24 shrink-0">
          <span className="text-xs text-gray-400">{formatDate(race.start_time)}</span>
          {formatTime(race.start_time) && (
            <span className="text-xs text-gray-300 font-mono">{formatTime(race.start_time)}</span>
          )}
        </div>

        {/* Badges discipline + genre (le genre passe dessous si la place manque sur mobile) */}
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 min-w-0 sm:shrink-0">
          <span className={`text-xs font-medium px-2 py-0.5 rounded-full whitespace-nowrap ${disciplineColor}`}>
            {race.discipline_display}
          </span>
          <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${genderColor}`}>
            {GENDER_LABEL[race.gender] ?? race.gender}
          </span>
        </div>

        {/* Bilan du prono (visible sans déplier) + bouton résultats */}
        <div className="ml-auto shrink-0 flex items-center gap-2">
          <PronoOutcome race={race} predictedIbuId={predictedIbuId} />
          {race.status === "en_cours" && <RaceStatusBadge status="en_cours" />}
          {race.status === "en_cours" ? null : race.is_past ? (
            <button
              onClick={toggle}
              aria-expanded={open}
              aria-label={open ? "Masquer les résultats" : "Voir les résultats"}
              className="flex items-center gap-1 p-2 -m-2 text-xs text-blue-600 hover:text-blue-800 font-medium transition-colors"
            >
              {/* Mobile : le chevron suffit, le texte ferait déborder la ligne */}
              <span className="hidden sm:inline">{loading ? "Chargement…" : open ? "Masquer" : "Résultats"}</span>
              {race.status === "provisoire" && (
                <span title="Résultats provisoires" aria-label="Résultats provisoires" className="cursor-help">⏳</span>
              )}
              <svg
                className={`w-4 h-4 sm:w-3.5 sm:h-3.5 transition-transform ${open ? "rotate-180" : ""} ${loading ? "animate-pulse sm:hidden" : ""}`}
                fill="none" stroke="currentColor" viewBox="0 0 24 24"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>
          ) : (
            <span className="text-xs text-gray-300">À venir</span>
          )}
        </div>
      </div>

      {/* Résultats dépliés */}
      {open && (
        <div className="pb-3 px-1">
          {error ? (
            <p className="text-xs text-red-500">{error}</p>
          ) : (
            <ResultsTable results={results ?? []} predictedIbuId={predictedIbuId} provisional={race.status === "provisoire"} />
          )}
        </div>
      )}
    </div>
  );
}

// ── Composant venue ───────────────────────────────────────

function VenueCard({
  venue,
  token,
  season,
  racePronos,
}: {
  venue: VenueInfo;
  token: string;
  season: string;
  racePronos: Record<string, string>;
}) {
  // États exclusifs, déduits du statut des courses (et non des dates) :
  // terminé dès que toutes les courses sont arrivées (résultats publiés),
  // planifié tant qu'aucune n'est partie, en cours entre les deux.
  const allPast = venue.races.every((r) => r.status === "provisoire" || r.status === "terminee");
  const allFuture = venue.races.every((r) => r.status === "a_venir");
  const ongoing = !allPast && !allFuture;

  return (
    <div className={`bg-white rounded-2xl border shadow-sm overflow-hidden ${
      ongoing ? "border-blue-300 ring-1 ring-blue-200" : "border-gray-200"
    }`}>
      {/* En-tête venue */}
      <div className={`px-5 py-3 flex items-center justify-between ${
        ongoing ? "bg-blue-50" : allPast ? "bg-gray-50" : "bg-white"
      }`}>
        <div>
          <div className="flex items-center gap-2">
            <span className="font-semibold text-gray-900">📍 {venue.location}</span>
            {ongoing && (
              <span className="shrink-0 inline-flex items-center whitespace-nowrap leading-none text-xs font-medium bg-blue-600 text-white px-2 py-1 rounded-full animate-pulse">
                En cours
              </span>
            )}
          </div>
          <p className="text-xs text-gray-500 mt-0.5">
            {formatDateRange(venue.start_date, venue.end_date)}
          </p>
        </div>
        <div className="text-right text-xs text-gray-400">
          {allPast ? "✅ Terminé" : allFuture ? "🗓 Planifié" : ""}
        </div>
      </div>

      {/* Liste des courses */}
      <div className="px-4 py-1">
        {venue.races.map((race) => (
          <RaceRow key={race.race_id} race={race} token={token} season={season} predictedIbuId={racePronos[race.race_id] ?? ""} />
        ))}
      </div>
    </div>
  );
}

// ── Page principale ───────────────────────────────────────

export default function CalendrierPage() {
  const { user, loading: authLoading } = useAuth();
  const { selected } = useSeason();
  const router = useRouter();

  const [venues, setVenues] = useState<VenueInfo[]>([]);
  const [racePronos, setRacePronos] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      router.push("/login");
      return;
    }

    const token = user.token;

    Promise.all([
      calendar.venues(token, selected.code),
      racePronostics.get(token, selected.code).catch(() => ({ pronos: {} })),
    ]).then(([venueData, pronosData]) => {
      setVenues(venueData);
      setRacePronos(pronosData.pronos);
    })
    .catch((e: unknown) => setError(e instanceof Error ? e.message : "Erreur de chargement"))
    .finally(() => setLoading(false));
  }, [user, authLoading, router, selected.code]);

  if (!user) return null;

  return (
    <div className="max-w-3xl mx-auto px-4 py-8">
      <div className="flex items-center justify-between gap-3 mb-1">
        <h1 className="text-2xl font-bold text-gray-900">📅 Calendrier & Résultats</h1>
        {/* Même style que "📅 Résultats" sur Pronos Course (les deux pages se renvoient l'une à l'autre) */}
        <Link
          href="/pronostics/course"
          className="shrink-0 inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 py-1 text-sm font-medium text-gray-600 shadow-sm transition-colors hover:border-gray-300 hover:bg-gray-50 hover:text-gray-900"
        >
          🎯 Pronos Course
        </Link>
      </div>
      <p className="text-sm text-gray-500 mb-6">
        Saison {selected.label} · Coupe du Monde IBU · Épreuves individuelles uniquement
        <span className="ml-2 text-yellow-600">· ★ = ton pronostic vainqueur</span>
      </p>

      {loading && (
        <div className="space-y-4">
          {[...Array(3)].map((_, i) => (
            <div key={i} className="h-32 bg-gray-100 rounded-2xl animate-pulse" />
          ))}
        </div>
      )}

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {!loading && !error && (
        <div className="space-y-4">
          {venues.map((venue) => (
            <VenueCard
              key={venue.event_id}
              venue={venue}
              token={user.token}
              season={selected.code}
              racePronos={racePronos}
            />
          ))}
          {venues.length === 0 && (
            <p className="text-center text-gray-400 py-12">Aucune compétition trouvée.</p>
          )}
        </div>
      )}
    </div>
  );
}
