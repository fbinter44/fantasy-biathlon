"""
Modèles Pydantic — Pronostics course par course.
"""

from pydantic import BaseModel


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


class LeagueRacePronosticsResponse(BaseModel):
    pronos: dict[str, list[LeagueRacePick]]  # {race_id: pronos des membres} — courses déjà commencées uniquement
