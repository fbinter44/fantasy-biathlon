from datetime import datetime, timedelta, timezone

from .current_standings import IBUCurrentStandings
from .competitions_api import IBUCompetitionsAPI
from .season_results import IBUSeasonResultsBuilder
from.evolutive_standings import IBUEvolutiveStandings
from utils.api_helpers import DISCIPLINE_CODES
from utils.biathlon_data import DISCIPLINE_MAP, GENDERS_CODES
from utils.cache_helpers import LIVE_REFRESH_MINUTES, STANDINGS_WINDOW_HOURS

# Discipline de classement IBU → clé DISCIPLINE_MAP (None = toutes, général)
STANDINGS_DISCIPLINE_KEYS = {
    "General": None,
    "Sprint": "sprint",
    "Pursuit": "pursuit",
    "Individual": "individual",
    "Mass Start": "mass_start",
}


class IBUClient:
    """
    Point d'entrée unique pour toutes les données IBU.

    Deux familles de méthodes, à ne pas mélanger :
      - load_standings() / load_results() : lecture directe (standings
        actuels, résultats de courses) via les API IBU en direct.
      - compute_cumulated_scores() / compute_evolutive_standings() :
        reconstruction historique venue par venue (utilisée par
        /classement/evolution), qui s'enchaîne dans cet ordre précis —
        chaque étape déclenche la précédente si besoin (cumulated_scores
        charge les résultats s'ils ne le sont pas déjà, evolutive_standings
        calcule cumulated_scores s'il n'existe pas encore) donc appeler
        directement compute_evolutive_standings() suffit dans la plupart
        des cas.
    """

    def __init__(self, season_code="2526"):
        self.season_code = season_code
        self.current_men_standings = IBUCurrentStandings("Men", season_code, client=self)
        self.current_women_standings = IBUCurrentStandings("Women", season_code, client=self)
        self.competitions = IBUCompetitionsAPI(season_code)
        self.season_results = IBUSeasonResultsBuilder(season_code)

        self.cumulated_scores = None
        self.cumulated_standings = {}
        self.season_progress = {}
    
    def load_standings(self):
        men = self.current_men_standings
        women = self.current_women_standings
        men.load_all()
        women.load_all()
        return men, women

    def load_results(self):
        self.competitions.load_venues_results()

    def get_season_progress(self):
        self.competitions.compute_progress_by_discipline()
        self.season_progress = self.competitions.progress_by_discipline

    def compute_cumulated_scores(self):
        """Construit self.cumulated_scores : timeline des standings cumulés
        venue par venue (voir IBUSeasonResultsBuilder.build), en s'assurant
        d'abord que les résultats de courses sont chargés."""
        if not self.competitions.venues:
            self.load_results()
        self.cumulated_scores = self.season_results.build(self.competitions.venues)

    def compute_evolutive_standings(self):
        """Remplit self.cumulated_standings : {index_venue: {"Men"/"Women":
        IBUEvolutiveStandings}} pour CHAQUE venue du calendrier de la saison
        (passées et futures), reconstruit à partir de self.cumulated_scores.
        Une venue future a un snapshot identique à la précédente (aucun
        point n'a pu s'y ajouter) — c'est à l'appelant de filtrer les venues
        sans résultat réel si besoin (voir /classement/evolution)."""
        if not self.cumulated_scores:
            self.compute_cumulated_scores()
        nb_venues = self.competitions.nb_venues
        for i in range(1, nb_venues + 1):
            self.cumulated_standings[i] = {}
            men_evolutive_standings = IBUEvolutiveStandings("Men", i, self.cumulated_scores, self.season_code)
            men_evolutive_standings.load_all()
            women_evolutive_standings = IBUEvolutiveStandings("Women", i, self.cumulated_scores, self.season_code)
            women_evolutive_standings.load_all()
            self.cumulated_standings[i]["Men"] = men_evolutive_standings
            self.cumulated_standings[i]["Women"] = women_evolutive_standings

    def _ensure_results(self):
        if not self.competitions.results_loaded:
            self.load_results()

    def all_races(self):
        self._ensure_results()
        return [ep for v in self.competitions.venues for ep in v.epreuves]

    def expected_race_count(self, gender: str, discipline: str) -> int:
        """Nombre de courses de ce genre ("Men"/"Women") et de cette discipline
        de classement IBU ("General", "Sprint"…) dont les résultats sont
        publiés — ce que le RaceCount du classement IBU doit avoir rattrapé."""
        disc_key = STANDINGS_DISCIPLINE_KEYS.get(discipline)
        return sum(
            1 for ep in self.all_races()
            if GENDERS_CODES.get(ep.category) == gender
            and (disc_key is None or DISCIPLINE_MAP.get(ep.discipline) == disc_key)
            and ep.has_results()
        )

    def standings_outdated(self) -> bool:
        """True si au moins un classement IBU en cache (général ou par
        discipline) n'intègre pas encore toutes les courses publiées."""
        for standings in (self.current_men_standings, self.current_women_standings):
            api = standings._api
            for discipline in DISCIPLINE_CODES[standings.gender]:
                if api.is_outdated(standings.gender, discipline, api.read_cache(standings.gender, discipline)):
                    return True
        return False

    def get_data_version(self) -> str:
        """
        Signature des données IBU sous-jacentes aux calculs dérivés (classement
        fantasy, scores…) : change dès qu'une course publie/modifie ses
        résultats ou change de statut. Tant qu'un classement IBU est en retard
        sur les résultats, on y ajoute un
        créneau de LIVE_REFRESH_MINUTES pour forcer un recalcul périodique —
        c'est ce recalcul qui relance le chargement des classements IBU.
        """
        now = datetime.now(timezone.utc)
        parts = [
            # Top 10 inclus : un classement provisoire corrigé (pénalité du
            # jury…) sans changer de nombre de lignes doit aussi invalider.
            f"{ep.race_id}:{ep.status(now)}:"
            + (",".join(ep.results["ibu_id"].astype(str).head(10)) if ep.has_results() else "")
            for ep in self.all_races()
            if ep.start_time <= now
        ]
        if self.standings_pending():
            parts.append(f"slot:{int(now.timestamp() // (LIVE_REFRESH_MINUTES * 60))}")
        return "|".join(parts)

    def standings_pending(self) -> bool:
        """Classements IBU en retard sur les résultats publiés, dans les
        STANDINGS_WINDOW_HOURS suivant la dernière course (au-delà, on ne
        signale plus rien : ex. course annulée après coup)."""
        now = datetime.now(timezone.utc)
        last_race_end = self.get_last_race_end()
        if last_race_end is None or now >= last_race_end + timedelta(hours=STANDINGS_WINDOW_HOURS):
            return False
        return self.standings_outdated()

    def get_last_race_end(self):
        """
        Retourne la date/heure de la dernière course terminée.
        """
        if not self.competitions.venues:
            self.load_results()

        # Récupérer toutes les épreuves
        all_races = []
        for v in self.competitions.venues:
            for ep in v.epreuves:
                all_races.append(ep)

        # Filtrer uniquement les courses passées
        now = datetime.now(timezone.utc)
        past_races = [ep for ep in all_races if ep.start_time <= now]

        if not past_races:
            return None  # aucune course encore terminée

        # Retourner la dernière course terminée
        return max(ep.start_time for ep in past_races)

