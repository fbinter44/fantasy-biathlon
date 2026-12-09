"""
Modèles Pydantic — Pronostics course par course.
"""

from typing import Optional

from pydantic import BaseModel

from backend.models.calendar import RaceStatus


class RacePronosticBody(BaseModel):
    ibu_id: str  # IBU ID de l'athlète pronostiqué vainqueur


class RacePronosticsResponse(BaseModel):
    pronos: dict[str, str]  # {race_id: ibu_id}


class LeagueRacePick(BaseModel):
    user_id: str
    username: str
    ibu_id: str
    name: str     # "FAMILLE Prénom" (IBUId brut si athlète inconnu)
    nation: str


class LeagueRacePronostics(BaseModel):
    race_id: str
    discipline_display: str
    gender: str                       # "Men" | "Women"
    start_time: str                   # ISO 8601 UTC
    status: RaceStatus                # voir backend/models/calendar.RaceStatus
    winner_ibu_id: Optional[str] = None   # None tant que les résultats ne sont pas publiés
    winner_name: Optional[str] = None
    picks: list[LeagueRacePick]       # pronos des membres — toujours vide pour une course à venir


class LeagueVenuePronostics(BaseModel):
    event_id: str
    location: str
    start_date: str
    end_date: str
    races: list[LeagueRacePronostics]  # ordre chronologique


class LeagueRacePronosticsResponse(BaseModel):
    nb_members: int
    venues: list[LeagueVenuePronostics]  # ordre chronologique, comme le calendrier
