"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import { leagues, type LeagueListItem } from "@/lib/api";

/**
 * Affiché à la place d'une page de ski club quand aucun club n'est
 * sélectionné sur cet appareil (après une déconnexion, ou dans l'appli
 * installée sur iPhone, qui ne partage pas la mémoire de Safari) — par
 * exemple en ouvrant une notification « départ de la course ».
 *   - un seul club → sélectionné automatiquement ;
 *   - plusieurs → un bouton par club ;
 *   - aucun → lien vers Mes Ski Clubs.
 */
export default function ClubPicker({ message }: { message: string }) {
  const { user, selectLeague } = useAuth();
  const [clubs, setClubs] = useState<LeagueListItem[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    leagues.mine(user.token)
      .then((list) => {
        if (cancelled) return;
        if (list.length === 1) selectLeague({ league_id: list[0].league_id, name: list[0].name });
        else setClubs(list);
      })
      .catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [user, selectLeague]);

  if (error) {
    return (
      <div className="mb-6 p-4 bg-blue-50 border-l-4 border-blue-400 rounded-xl text-blue-800 text-sm">
        <b>ℹ️</b> {message} <Link href="/ligues" className="font-semibold underline">Mes Ski Clubs</Link>
      </div>
    );
  }

  // Chargement, ou club unique en cours de sélection
  if (clubs === null) return <div className="mb-6 h-20 rounded-xl bg-violet-50 animate-pulse" />;

  if (clubs.length === 0) {
    return (
      <div className="mb-6 p-4 bg-violet-50 border border-violet-200 rounded-xl text-sm text-violet-900">
        <p className="mb-3">Tu ne fais encore partie d&apos;aucun ski club.</p>
        <Link
          href="/ligues"
          className="inline-block px-4 py-2 rounded-full bg-violet-600 text-white font-medium hover:bg-violet-700 transition-colors"
        >
          Créer ou rejoindre un ski club
        </Link>
      </div>
    );
  }

  return (
    <div className="mb-6 p-4 bg-violet-50 border border-violet-200 rounded-xl">
      <p className="text-sm text-violet-900 mb-3">{message}</p>
      <div className="flex flex-wrap gap-2">
        {clubs.map((club) => (
          <button
            key={club.league_id}
            onClick={() => selectLeague({ league_id: club.league_id, name: club.name })}
            className="max-w-full truncate px-4 py-2 rounded-full border border-violet-200 bg-white text-violet-800 text-sm font-semibold hover:bg-violet-100 transition-colors"
          >
            {club.name}
          </button>
        ))}
      </div>
    </div>
  );
}
