"use client";

import { useEffect, useState } from "react";
import { calendar, DataStatus } from "@/lib/api";

/**
 * Bandeau d'avertissement sur la fraîcheur des données IBU : résultats
 * provisoires, classements IBU (points saison) pas encore
 * à jour de la dernière course. N'affiche rien quand tout est définitif.
 */
export default function DataStatusBanner({ token, season }: { token?: string; season: string }) {
  const [status, setStatus] = useState<DataStatus | null>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    calendar.status(token, season)
      .then((s) => { if (!cancelled) setStatus(s); })
      .catch(() => { /* bandeau facultatif : silencieux en cas d'erreur */ });
    return () => { cancelled = true; };
  }, [token, season]);

  if (!status) return null;

  // Les courses en direct sont signalées par le bandeau "En direct" (RaceNotifications)
  const messages: string[] = [];
  if (status.provisional_races > 0) {
    messages.push(
      `⏳ ${status.provisional_races} course${status.provisional_races > 1 ? "s" : ""} aux résultats provisoires : les points course correspondants peuvent encore changer jusqu'à l'homologation officielle.`
    );
  }
  if (status.standings_pending) {
    messages.push("⏳ Les points saison (Top 5, globes) n'intègrent pas encore la dernière course : le classement IBU est en cours de mise à jour.");
  }
  if (messages.length === 0) return null;

  return (
    <div className="mb-4 px-4 py-3 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-900 space-y-1">
      {messages.map((m) => <p key={m}>{m}</p>)}
    </div>
  );
}
