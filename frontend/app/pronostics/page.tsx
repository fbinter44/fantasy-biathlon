"use client";

import { Suspense, useEffect, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import { useSeason } from "@/context/SeasonContext";
import { calendar, pronostics, racePronostics, PronosticsResponse, VenueInfo } from "@/lib/api";
import { getPronosDeadline } from "@/lib/season";
import { countFilledPronos } from "@/lib/utils";

const SEASON_FIELDS = 18; // 2 × top 5 + 8 globes
const GENDER_LABEL: Record<string, string> = { Men: "H", Women: "F" };

// ─── Formatage ────────────────────────────────────────────────────────────────

function formatDay(date: Date): string {
  return date.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}

/** ex. "sam. 20 déc. à 14:30" */
function formatRaceDate(date: Date): string {
  const day = date.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
  const time = date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  return `${day} à ${time}`;
}

// ─── État affiché sur chaque carte ───────────────────────────────────────────

interface CardStatus {
  todo: boolean;      // une action est attendue → pastille "À faire"
  lines: ReactNode[]; // lignes d'état
}

function seasonStatus(
  pronos: PronosticsResponse | null, seasonCode: string, isReadOnly: boolean, now: number,
): CardStatus {
  const filled = pronos ? countFilledPronos({ ...pronos.top5_h }, { ...pronos.top5_f }, { ...pronos.globes }) : 0;
  const deadline = getPronosDeadline(seasonCode);
  const locked = isReadOnly || (deadline !== null && now > deadline.getTime());
  const complete = filled >= SEASON_FIELDS;
  const count = `${filled}/${SEASON_FIELDS}`;

  if (locked) {
    return {
      todo: false,
      lines: [filled === 0
        ? <>🔒 Aucun prono saison</>
        : <>{complete ? "✅" : "🔒"} {count} · Verrouillé</>],
    };
  }
  const until = deadline ? formatDay(deadline) : null;
  if (complete) {
    return { todo: false, lines: [<>✅ {count} · Modifiable jusqu&apos;au {until ?? "début de saison"}</>] };
  }
  const daysLeft = deadline ? Math.ceil((deadline.getTime() - now) / 86_400_000) : null;
  return {
    todo: true,
    lines: [
      <>⚠️ {count} rempli{filled > 1 ? "s" : ""}</>,
      until && <>À compléter avant le {until}{daysLeft !== null && daysLeft <= 7 ? ` (J-${daysLeft})` : ""}</>,
    ].filter(Boolean),
  };
}

function raceStatus(
  venues: VenueInfo[], pronos: Record<string, string>, isReadOnly: boolean, now: number,
): CardStatus {
  const races = venues.flatMap((v) => v.races.map((r) => ({ ...r, location: v.location, event_id: v.event_id })));
  if (races.length === 0) return { todo: false, lines: [<>📅 Calendrier pas encore publié</>] };

  if (isReadOnly) {
    const done = races.filter((r) => pronos[r.race_id]).length;
    return { todo: false, lines: [<>🔒 {done}/{races.length} courses pronostiquées</>] };
  }

  const upcoming = races
    .filter((r) => new Date(r.start_time).getTime() > now)
    .sort((a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime());
  const next = upcoming[0];
  if (!next) return { todo: false, lines: [<>🏁 Saison terminée</>] };

  // Courses du prochain week-end encore sans prono
  const missing = upcoming.filter((r) => r.event_id === next.event_id && !pronos[r.race_id]).length;
  const start = new Date(next.start_time);

  return {
    todo: missing > 0,
    lines: [
      missing > 0
        ? <>⚠️ {missing} course{missing > 1 ? "s" : ""} sans prono à {next.location}</>
        : <>✅ Week-end de {next.location} au complet</>,
      <>📅 Prochaine course :<br />
        <b className="font-semibold">{next.discipline_display} {GENDER_LABEL[next.gender] ?? next.gender}</b>,{" "}
        {formatRaceDate(start)}</>,
      pronos[next.race_id] ? <>🎯 Ton prono est fait</> : <>🎯 Pas encore de prono</>,
    ],
  };
}

// ─── Carte ────────────────────────────────────────────────────────────────────

const THEMES = {
  // Bleu glacier pour la saison, orange pour les courses
  sky: {
    card: "border-sky-200 bg-linear-to-br from-sky-50 via-white to-blue-100 hover:border-sky-400",
    title: "group-hover:text-sky-700",
    status: "bg-white/70 border-sky-100",
  },
  orange: {
    card: "border-orange-200 bg-linear-to-br from-orange-50 via-white to-amber-100 hover:border-orange-400",
    title: "group-hover:text-orange-700",
    status: "bg-white/70 border-orange-100",
  },
};

function HubCard({
  href, icon, title, subtitle, theme, status,
}: {
  href: string;
  icon: string;
  title: string;
  subtitle: string;
  theme: keyof typeof THEMES;
  status: CardStatus | null; // null = en cours de chargement
}) {
  const t = THEMES[theme];
  const [infoOpen, setInfoOpen] = useState(false); // bulle "i" ouverte au toucher (mobile, pas de survol)
  return (
    <Link
      href={href}
      className={`group relative flex flex-col gap-4 rounded-2xl border-2 p-6 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-lg ${t.card} ${
        status?.todo ? "ring-2 ring-red-300 ring-offset-2" : ""
      }`}
    >
      {status?.todo && (
        <span className="absolute -top-2.5 right-4 px-2.5 py-0.5 rounded-full bg-red-500 text-white text-xs font-semibold shadow">
          À faire
        </span>
      )}

      <div className="flex items-center gap-4">
        <span className="w-14 h-14 shrink-0 flex items-center justify-center rounded-2xl bg-white text-3xl shadow-md">
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <p className={`text-lg font-semibold text-gray-900 transition-colors ${t.title}`}>
            {title}
            {/* Bulle "i" en exposant : description au survol (ordinateur) ou au toucher (mobile) */}
            <span
              className="group/info relative inline-block align-super ml-1"
              onMouseLeave={() => setInfoOpen(false)}
            >
              <button
                type="button"
                aria-label={subtitle}
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); setInfoOpen((o) => !o); }}
                className="w-4 h-4 inline-flex items-center justify-center rounded-full border border-gray-300 bg-white text-[10px] font-bold italic text-gray-500 leading-none hover:border-gray-400 hover:text-gray-700"
              >
                i
              </button>
              <span
                role="tooltip"
                className={`absolute left-1/2 -translate-x-1/2 bottom-full mb-2 w-max max-w-[14rem] px-2.5 py-1.5 rounded-lg bg-gray-900 text-white text-xs font-normal leading-snug shadow-lg z-10 pointer-events-none transition-opacity ${
                  infoOpen ? "opacity-100" : "opacity-0 group-hover/info:opacity-100"
                }`}
              >
                {subtitle}
              </span>
            </span>
          </p>
        </div>
      </div>

      <div className={`rounded-xl border px-3 py-2.5 text-sm text-gray-700 space-y-1 min-h-[4.5rem] ${t.status}`}>
        {status ? (
          status.lines.map((line, i) => <p key={i}>{line}</p>)
        ) : (
          <>
            <div className="h-3.5 w-3/4 rounded bg-gray-200/70 animate-pulse" />
            <div className="h-3.5 w-1/2 rounded bg-gray-200/70 animate-pulse" />
          </>
        )}
      </div>
    </Link>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

function PronosticsHubContent() {
  const { user, loading: authLoading } = useAuth();
  const { selected, isReadOnly } = useSeason();
  const router = useRouter();
  const searchParams = useSearchParams();
  const pronosRequis = searchParams?.get("pronos_requis") === "1";

  const [seasonCard, setSeasonCard] = useState<CardStatus | null>(null);
  const [raceCard, setRaceCard] = useState<CardStatus | null>(null);

  useEffect(() => {
    if (authLoading) return;
    if (!user) router.push("/login");
  }, [user, authLoading, router]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    Promise.allSettled([
      pronostics.me(user.token, selected.code),
      calendar.venues(user.token, selected.code),
      racePronostics.get(user.token, selected.code),
    ]).then(([seasonRes, venuesRes, raceRes]) => {
      if (cancelled) return;
      const now = Date.now();
      setSeasonCard(seasonStatus(
        seasonRes.status === "fulfilled" ? seasonRes.value : null, selected.code, isReadOnly, now,
      ));
      // État des courses : seulement si le calendrier a pu être chargé (sinon pas d'état, juste le lien)
      setRaceCard(venuesRes.status === "fulfilled"
        ? raceStatus(venuesRes.value, raceRes.status === "fulfilled" ? raceRes.value.pronos : {}, isReadOnly, now)
        : { todo: false, lines: [] });
    });
    return () => { cancelled = true; };
  }, [user, selected.code, isReadOnly]);

  if (authLoading || !user) return null;

  // Sous-titre : résumé de ce qu'il reste à faire (une fois l'état chargé)
  const loaded = seasonCard !== null && raceCard !== null;
  const todoCount = [seasonCard, raceCard].filter((c) => c?.todo).length;
  const headline = !loaded || isReadOnly
    ? { text: "Quel type de pronostics veux-tu gérer ?", className: "text-gray-500" }
    : todoCount > 0
      ? { text: "🔔 Il te reste des pronos à remplir 👇", className: "text-red-600" }
      : { text: "✅ Tout est à jour, bravo !", className: "text-green-700" };

  return (
    <div className="min-h-[70vh] flex flex-col items-center justify-center px-4 py-10">
      {pronosRequis && (
        <div className="w-full max-w-2xl mb-8 p-4 bg-amber-50 border-2 border-amber-300 rounded-2xl text-center">
          <p className="text-amber-800 font-semibold">
            ⚠️ Remplis d&apos;abord tes pronos saison
          </p>
          <p className="text-sm text-amber-700 mt-1">
            Les pages de ton ski club (pronos, classement, détail des scores…) ne
            sont accessibles qu&apos;une fois tes pronos saison soumis.
          </p>
        </div>
      )}

      {/* En-tête : pastille + titre sur une ligne, saison, puis sous-titre qui
          résume l'état des pronos */}
      <div className="flex flex-col items-center text-center mb-10">
        <h1 className="flex items-center gap-3 text-3xl font-extrabold tracking-tight text-gray-900">
          <span className="w-12 h-12 flex items-center justify-center rounded-2xl bg-linear-to-br from-sky-500 to-orange-400 text-2xl shadow-lg shadow-sky-500/20">
            📝
          </span>
          Mes Pronos
        </h1>
        <span className="mt-2 px-2.5 py-0.5 rounded-full bg-gray-100 text-gray-600 text-xs font-medium">
          Saison {selected.label}
        </span>
        <p className={`mt-3 text-sm font-medium ${headline.className}`}>{headline.text}</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 w-full max-w-2xl">
        <HubCard
          href="/pronostics/saison"
          icon="🏔️"
          title="Saison"
          subtitle="Top 5 général et vainqueurs de globe"
          theme="sky"
          status={seasonCard}
        />
        <HubCard
          href="/pronostics/course"
          icon="🎯"
          title="Course"
          subtitle="Vainqueur de chaque épreuve"
          theme="orange"
          status={raceCard}
        />
      </div>

      {/* Renvoi vers le règlement */}
      <Link
        href="/reglement"
        className="group mt-6 w-full max-w-2xl flex items-center gap-3 px-4 py-3 rounded-2xl border border-dashed border-gray-300 bg-white/60 hover:bg-white hover:border-gray-400 transition-colors"
      >
        <span className="text-2xl shrink-0">📖</span>
        <p className="flex-1 text-sm text-gray-600">
          <span className="font-semibold text-gray-800">Pas sûr des règles ?</span>
          <br />
          Jette un œil au règlement pour savoir comment marquer un maximum de points.
        </p>
        <span className="shrink-0 whitespace-nowrap rounded-full bg-gray-900 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors group-hover:bg-gray-700">
          Lire
        </span>
      </Link>
    </div>
  );
}

export default function PronosticsHubPage() {
  return (
    <Suspense fallback={null}>
      <PronosticsHubContent />
    </Suspense>
  );
}
