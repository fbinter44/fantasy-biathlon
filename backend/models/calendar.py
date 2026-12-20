"""
Modèles Pydantic — Calendrier & Résultats IBU.
"""

from typing import Literal

from pydantic import BaseModel

# Statut d'une course (voir core/ibu/competitions_api.Epreuve.status) :
# a_venir → en_cours (IsLive) → provisoire (résultats publiés, pas OFFICIAL)
# → terminee (OFFICIAL)
RaceStatus = Literal["a_venir", "en_cours", "provisoire", "terminee"]


class RaceInfo(BaseModel):
    race_id: str
    short_desc: str
    discipline: str          # "sprint" | "pursuit" | "individual" | "mass_start"
    discipline_display: str  # "Sprint" | "Poursuite" | "Individuel" | "Mass Start"
    gender: str              # "Men" | "Women"
    start_time: str          # ISO 8601 UTC
    is_past: bool
    status: RaceStatus
    # Vainqueur (résultats provisoires ou officiels), pour afficher "bon prono /
    # raté / pas de prono" sans déplier les résultats. None tant qu'il n'y en a pas.
    winner_ibu_id: str | None = None


class LiveRace(BaseModel):
    """Course en direct, pour la bottom sheet "En direct"."""
    race_id: str
    discipline_display: str  # "Sprint" | "Poursuite" | …
    gender: str              # "Men" | "Women"
    location: str
    start_time: str          # ISO 8601 UTC
    my_pick_name: str | None = None  # prono course du joueur connecté (None = pas de prono)


class RecentResult(BaseModel):
    """Course homologuée (OFFICIAL) récemment, pour la bottom sheet
    "Nouveaux résultats disponibles"."""
    race_id: str
    discipline_display: str
    gender: str
    location: str
    winner_name: str | None = None
    my_pick_name: str | None = None  # None = pas de prono
    my_points: int | None = None     # 10 / 0, None si pas de prono


class DataStatus(BaseModel):
    """État de fraîcheur des données IBU, pour les bandeaux d'avertissement."""
    live: list[LiveRace] = []
    recent_results: list[RecentResult] = []
    live_races: int          # courses en direct
    provisional_races: int   # courses avec résultats provisoires
    standings_pending: bool  # classements IBU (points saison) pas encore à jour de la dernière course


class VenueInfo(BaseModel):
    event_id: str
    location: str
    start_date: str          # ISO date
    end_date: str            # ISO date
    races: list[RaceInfo]


class RaceResult(BaseModel):
    rank: int
    name: str
    ibu_id: str
    nation: str
    flag: str
    points: float
    # Formats IBU, None si non communiqués
    total_time: str | None = None      # "32:15.3"
    behind: str | None = None          # "+10.7" ("0.0" pour le vainqueur)
    shootings: str | None = None       # fautes par tir : "0+0+1+0"
    shooting_total: str | None = None  # total des fautes : "1"
