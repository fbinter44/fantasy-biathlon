"""
Routes pronostics course par course.

GET  /race-pronostics          → {race_id: ibu_id} pour l'utilisateur connecté
GET  /race-pronostics/league/{league_id} → calendrier par week-end + pronos des membres d'un ski club (courses commencées uniquement)
PUT  /race-pronostics/{race_id} → définit le vainqueur pronostiqué d'une course
DELETE /race-pronostics/{race_id} → supprime le pronostic d'une course
"""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query

from backend.config import Settings, get_settings
from backend.dependencies import get_current_user
from backend.models.race_pronostics import (
    RacePronosticBody, RacePronosticsResponse,
    LeagueRacePick, LeagueRacePronostics, LeagueVenuePronostics, LeagueRacePronosticsResponse,
)
from backend.routers.calendar import DISCIPLINE_DISPLAY
from backend.services.db import (
    get_all_users,
    get_league_by_id,
    get_all_race_pronostics,
    get_race_pronostics_by_user,
    upsert_race_pronostic,
    delete_race_pronostic,
)
from core.ibu.client import IBUClient
from utils.biathlon_data import ATHLETES_BY_IBUID, GENDERS_CODES, VENUES_NAMES
from utils.sheets import parse_members

router = APIRouter(prefix="/race-pronostics", tags=["race-pronostics"])


def _find_race(race_id: str, settings: Settings, season: str):
    """Cherche une épreuve dans le calendrier IBU. Lève 404 si introuvable."""
    client = IBUClient(season_code=season)
    client.competitions.load_venues()
    for venue in client.competitions.venues:
        for ep in venue.epreuves:
            if ep.race_id == race_id:
                return ep
    raise HTTPException(status_code=404, detail="Course introuvable.")


@router.get("", response_model=RacePronosticsResponse)
def get_my_race_pronostics(
    season: str = Query(None),
    settings: Settings = Depends(get_settings),
    user_id: str = Depends(get_current_user),
):
    s = season or settings.ibu_season_code
    pronos = get_race_pronostics_by_user(user_id, settings, s)
    return RacePronosticsResponse(pronos=pronos)


def _athlete_name(ibu_id: str) -> str:
    info = ATHLETES_BY_IBUID.get(ibu_id)
    return f"{info['FamilyName']} {info['GivenName']}" if info else ibu_id


def _winner_ibu_id(ep) -> str | None:
    """Vainqueur d'une course commencée, None tant que les résultats ne sont
    pas publiés — même règle que le calcul des points (backend/routers/score.py)."""
    ep.load_results()
    if ep.results is None or ep.results.empty:
        return None
    w_row = ep.results[ep.results["rank"].astype(str) == "1"]
    return str(w_row.iloc[0]["ibu_id"]) if not w_row.empty else None


@router.get("/league/{league_id}", response_model=LeagueRacePronosticsResponse)
def get_league_race_pronostics(
    league_id: str,
    season: str = Query(None),
    settings: Settings = Depends(get_settings),
    user_id: str = Depends(get_current_user),
):
    s = season or settings.ibu_season_code
    league = get_league_by_id(league_id, settings)
    if not league:
        raise HTTPException(status_code=404, detail="Ski club introuvable.")
    members = parse_members(league.get("members", ""))
    if user_id not in members:
        raise HTTPException(status_code=403, detail="Tu ne fais pas partie de ce ski club.")

    all_pronos = get_all_race_pronostics(settings, s)
    usernames = {u["user_id"]: u["username"] for u in get_all_users(settings)}

    client = IBUClient(season_code=s)
    client.competitions.load_venues()
    now = datetime.now(timezone.utc)

    venues = []
    for venue in client.competitions.venues:
        if not venue.epreuves:
            continue
        raw_location = venue.epreuves[0].location
        races = []
        for ep in sorted(venue.epreuves, key=lambda e: e.start_time):
            picks: list[LeagueRacePick] = []
            winner_ibu = None
            if ep.start_time > now:
                # Avant le départ, les pronos des autres pourraient encore être
                # copiés : on ne renvoie que le statut, jamais les choix.
                status = "a_venir"
            else:
                for uid in members:
                    ibu_id = all_pronos.get(uid, {}).get(ep.race_id)
                    if not ibu_id:
                        continue
                    info = ATHLETES_BY_IBUID.get(ibu_id)
                    picks.append(LeagueRacePick(
                        user_id=uid,
                        username=usernames.get(uid, uid),
                        ibu_id=ibu_id,
                        name=_athlete_name(ibu_id),
                        nation=info.get("NAT", "") if info else "",
                    ))
                winner_ibu = _winner_ibu_id(ep)
                status = ep.status(now)
                if status == "en_cours":
                    winner_ibu = None  # pas de vainqueur affiché pendant le direct

            races.append(LeagueRacePronostics(
                race_id=ep.race_id,
                discipline_display=DISCIPLINE_DISPLAY.get(ep.discipline, ep.discipline),
                gender=GENDERS_CODES.get(ep.category, ep.category),
                start_time=ep.start_time.isoformat(),
                status=status,
                winner_ibu_id=winner_ibu,
                winner_name=_athlete_name(winner_ibu) if winner_ibu else None,
                picks=picks,
            ))

        venues.append(LeagueVenuePronostics(
            event_id=venue.event_id,
            location=VENUES_NAMES.get(raw_location, raw_location),
            start_date=venue.start_date.isoformat(),
            end_date=venue.end_date.isoformat(),
            races=races,
        ))
    return LeagueRacePronosticsResponse(nb_members=len(members), venues=venues)


@router.put("/{race_id}", response_model=RacePronosticsResponse)
def set_race_pronostic(
    race_id: str,
    body: RacePronosticBody,
    season: str = Query(None),
    settings: Settings = Depends(get_settings),
    user_id: str = Depends(get_current_user),
):
    s = season or settings.ibu_season_code
    ep = _find_race(race_id, settings, s)

    # Refus si la course est déjà passée (protection côté serveur)
    if ep.start_time <= datetime.now(timezone.utc):
        raise HTTPException(
            status_code=400,
            detail="La course a débuté, tu ne peux plus modifier ton pronostic.",
        )

    upsert_race_pronostic(user_id, race_id, body.ibu_id, settings, s)
    pronos = get_race_pronostics_by_user(user_id, settings, s)
    return RacePronosticsResponse(pronos=pronos)


@router.delete("/{race_id}", status_code=204)
def delete_my_race_pronostic(
    race_id: str,
    season: str = Query(None),
    settings: Settings = Depends(get_settings),
    user_id: str = Depends(get_current_user),
):
    s = season or settings.ibu_season_code
    ep = _find_race(race_id, settings, s)
    if ep.start_time <= datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="La course a débuté, tu ne peux plus modifier ton pronostic.")
    delete_race_pronostic(user_id, race_id, settings, s)
