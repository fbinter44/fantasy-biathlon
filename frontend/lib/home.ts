/**
 * Page d'accueil après connexion (et du logo Clean Shot) : Mes Résultats.
 * Pendant l'intersaison, Mes Résultats est bloquée par le sablier (AppGuard) :
 * on reste alors sur Mes Ski Clubs, accessible toute l'année.
 */
export function homePath(isOffSeason: boolean): string {
  return isOffSeason ? "/ligues" : "/mes-resultats";
}
