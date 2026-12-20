import type { RaceStatus } from "@/lib/api";

/** Libellés et couleurs des statuts de course, partagés par toutes les pages. */
export const RACE_STATUS_BADGE: Record<RaceStatus, { label: string; className: string; hint: string }> = {
  a_venir: {
    label: "🗓 À venir",
    className: "bg-gray-100 text-gray-500",
    hint: "Le départ n'a pas encore été donné.",
  },
  en_cours: {
    label: "En cours",
    className: "bg-blue-600 text-white animate-pulse",
    hint: "Course en direct — résultats publiés dès l'arrivée.",
  },
  provisoire: {
    label: "⏳ Provisoire",
    className: "bg-amber-100 text-amber-800",
    hint: "Résultats provisoires : ils peuvent encore changer (réclamations, jury) jusqu'à leur homologation officielle par l'IBU.",
  },
  terminee: {
    label: "✅ Terminée",
    className: "bg-green-50 text-green-700",
    hint: "Résultats officiels.",
  },
};

export default function RaceStatusBadge({ status, className = "", label }: { status: RaceStatus; className?: string; label?: string }) {
  const badge = RACE_STATUS_BADGE[status];
  return (
    <span
      title={badge.hint}
      className={`shrink-0 inline-flex items-center justify-center whitespace-nowrap leading-none text-xs font-medium px-2 py-1 rounded-full ${badge.className} ${className}`}
    >
      {label ?? badge.label}
    </span>
  );
}
