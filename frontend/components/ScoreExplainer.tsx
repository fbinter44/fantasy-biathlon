// Encart repliable « Comment lire ces points ? » — distingue les points saison
// (projection sur le classement IBU actuel, encore mouvants) des points course
// (acquis définitivement). Repris sur toutes les pages qui affichent des scores.
export default function ScoreExplainer({ className = "" }: { className?: string }) {
  return (
    <details className={`group bg-blue-50/60 border border-blue-100 rounded-xl text-sm ${className}`}>
      <summary className="cursor-pointer select-none px-4 py-2.5 text-blue-800 font-medium list-none flex items-center gap-2">
        <span>ℹ️ Comment lire ces points ?</span>
        <span className="ml-auto text-blue-400 transition-transform group-open:rotate-180">▾</span>
      </summary>
      <div className="px-4 pb-3 space-y-2 text-gray-700">
        <p>
          📸 <strong>Points saison</strong> (top 5 hommes, top 5 femmes, petits globes) : <strong>une projection</strong>.
          Ils sont calculés comme si la saison s&apos;arrêtait aujourd&apos;hui, d&apos;après le classement général IBU actuel.
          Ils montent ou descendent après chaque course et ne seront définitifs qu&apos;à la fin de la saison.
        </p>
        <p>
          ✅ <strong>Points course</strong> : <strong>acquis</strong>. Dès qu&apos;un prono course est bon,
          les points sont à toi pour de bon.
        </p>
      </div>
    </details>
  );
}
