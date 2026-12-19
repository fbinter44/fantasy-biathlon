import Link from "next/link";

/**
 * Bouton de retour vers une page parente (ex. Mes Pronos).
 * Lien explicite plutôt que router.back() : arrivé par un lien direct ou un
 * favori, "précédent" pouvait faire sortir de l'appli.
 */
export default function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="group inline-flex items-center gap-1 rounded-full border border-gray-200 bg-white py-1 pl-2 pr-3 text-sm font-medium text-gray-600 shadow-sm transition-colors hover:border-gray-300 hover:bg-gray-50 hover:text-gray-900"
    >
      <svg
        aria-hidden
        className="h-4 w-4 transition-transform group-hover:-translate-x-0.5"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.5}
        viewBox="0 0 24 24"
      >
        <path strokeLinecap="round" strokeLinejoin="round" d="M15 18l-6-6 6-6" />
      </svg>
      {label}
    </Link>
  );
}
