// Statut de chaque catégorie de points — projection (points saison, d'après le
// classement IBU actuel) ou acquis (courses). Affiché au survol partout où les
// scores apparaissent (Classement du Ski Club, Mes Résultats).

export type ScoreCategory = "total" | "men" | "women" | "globes" | "races";

export const SCORE_HINTS: Record<ScoreCategory, { icon: string; hint: string }> = {
  total:  { icon: "📸", hint: "Projection : points saison projetés + points courses acquis" },
  men:    { icon: "📸", hint: "Top 5 général hommes. Projection — d'après le classement général IBU actuel, évolue après chaque course" },
  women:  { icon: "📸", hint: "Top 5 général femmes. Projection — d'après le classement général IBU actuel, évolue après chaque course" },
  globes: { icon: "📸", hint: "Projection — d'après les leaders actuels de chaque discipline, évolue après chaque course" },
  races:  { icon: "✅", hint: "Acquis — points définitifs dès la publication des résultats" },
};
