"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import { useSeason } from "@/context/SeasonContext";
import { calendar, LiveRace } from "@/lib/api";

const GENDER_LABEL: Record<string, string> = { Men: "H", Women: "F" };
const DISMISSED_KEY = "liveSheetDismissed";
const POLL_MS = 5 * 60 * 1000;
const IBU_LIVE_URL = "https://www.biathlonresults.com/";

function readDismissed(): string[] {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "[]");
  } catch {
    return [];
  }
}

/**
 * Bottom sheet "🟢 En direct", affichée sur toutes les pages pendant une
 * course de la saison en cours. Fermée → mémorisée par course (localStorage) :
 * elle ne revient pas pour cette course, mais réapparaît à la suivante.
 */
export default function LiveRaceSheet() {
  const { user, currentLeague, hasPronos } = useAuth();
  const { defaultSeason } = useSeason();
  const [live, setLive] = useState<LiveRace[]>([]);
  const [dismissed, setDismissed] = useState<string[]>(readDismissed);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const load = () =>
      calendar.status(user.token, defaultSeason.code)
        .then((s) => { if (!cancelled) setLive(s.live ?? []); })
        .catch(() => { /* facultatif : silencieux en cas d'erreur */ });
    load();
    const id = setInterval(load, POLL_MS);
    return () => { cancelled = true; clearInterval(id); };
  }, [user, defaultSeason.code]);

  const race = user ? live.find((r) => !dismissed.includes(r.race_id)) : undefined;
  if (!race) return null;

  function dismiss() {
    // On ne garde que les courses encore en direct, pour ne pas faire grossir la liste
    const next = [...dismissed.filter((id) => live.some((r) => r.race_id === id)), race!.race_id];
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
    setDismissed(next);
  }

  const start = new Date(race.start_time).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  const canSeeClub = !!currentLeague && hasPronos;

  return (
    <div className="fixed inset-x-0 bottom-0 z-50 flex justify-center px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pointer-events-none">
      <div
        role="dialog"
        aria-label="Course en direct"
        className="pointer-events-auto w-full max-w-md bg-white rounded-2xl shadow-2xl border border-gray-200 p-4 animate-[slideUp_0.3s_ease-out]"
      >
        <div className="flex items-start gap-3">
          <span className="relative mt-1.5 flex h-2.5 w-2.5 shrink-0">
            <span className="absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75 animate-ping" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-green-500" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-gray-900">
              En direct · {race.discipline_display} {GENDER_LABEL[race.gender] ?? race.gender} · {race.location}
            </p>
            <p className="text-sm text-gray-500 mt-0.5">
              Départ {start} —{" "}
              {race.my_pick_name
                ? <>ton prono : <strong className="text-gray-700">{race.my_pick_name}</strong></>
                : "tu n'as pas pronostiqué cette course"}
            </p>
          </div>
          <button
            onClick={dismiss}
            aria-label="Fermer"
            className="shrink-0 -mt-1 -mr-1 p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100"
          >
            ✕
          </button>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {canSeeClub && (
            <Link
              href="/ligue/pronostics?vue=courses"
              onClick={dismiss}
              className="flex-1 text-center whitespace-nowrap px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
            >
              Voir les pronos du club
            </Link>
          )}
          <a
            href={IBU_LIVE_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={dismiss}
            className={`flex-1 text-center whitespace-nowrap px-4 py-2 rounded-xl text-sm font-medium ${
              canSeeClub ? "bg-gray-100 text-gray-700 hover:bg-gray-200" : "bg-blue-600 text-white hover:bg-blue-700"
            }`}
          >
            Suivre le direct ↗
          </a>
        </div>
      </div>
    </div>
  );
}
