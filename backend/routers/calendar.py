"""
Routes calendrier et résultats officiels IBU.

GET /calendar                    → liste des venues avec leurs courses (auth requise)
GET /calendar/{race_id}/results  → résultats top 40 / top 30 mass start (auth requise)
"""

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query

from backend.config import Settings, get_settings
from backend.dependencies import get_current_user
from backend.models.calendar import DataStatus, LiveRace, RaceInfo, RaceResult, RecentResult, VenueInfo
from backend.services.db import get_race_pronostics_by_user
from core.ibu.client import IBUClient
from utils.biathlon_data import ATHLETES_BY_IBUID, DISCIPLINE_MAP, GENDERS_CODES, FLAGS, VENUES_NAMES

router = APIRouter(prefix="/calendar", tags=["calendar"])

DISCIPLINE_DISPLAY = {
    "SP": "Sprint",
    "PU": "Poursuite",
    "MS": "Mass Start",
    "IN": "Individuel",
    "SI": "Individuel",
}

# Mass start : 30 participants max, autres : top 40
TOP_LIMIT = {"MS": 30}
DEFAULT_TOP = 40


RECENT_RESULTS_HOURS = 24  # fenêtre de la bottom sheet "Nouveaux résultats"


def _athlete_name(ibu_id: str) -> str:
    info = ATHLETES_BY_IBUID.get(ibu_id)
    return f"{info['FamilyName']} {info['GivenName']}" if info else ibu_id


def _winner_ibu_id(ep) -> str | None:
    """Vainqueur d'une course aux résultats chargés (rang "1"), sinon None."""
    if not ep.has_results():
        return None
    w_row = ep.results[ep.results["rank"].astype(str) == "1"]
    return str(w_row.iloc[0]["ibu_id"]) if not w_row.empty else None


def _text(value) -> str | None:
    """Texte IBU, ou None si absent (None, NaN pandas, chaîne vide)."""
    return value if isinstance(value, str) and value else None


def _build_client(settings: Settings, season: str | None = None) -> IBUClient:
    return IBUClient(season_code=season or settings.ibu_season_code)


@router.get("", response_model=list[VenueInfo])
def get_calendar(
    season: str = Query(None),
    settings: Settings = Depends(get_settings),
    _user_id: str = Depends(get_current_user),
):
    """Retourne toutes les venues de la saison avec leurs épreuves individuelles."""
    client = _build_client(settings, season)
    # Résultats chargés aussi (lecture du cache, sauf course active) : le
    # statut provisoire / terminée en dépend.
    client.competitions.load_venues_results()

    now = datetime.now(timezone.utc)
    venues_out = []

    for venue in client.competitions.venues:
        if not venue.epreuves:
            continue

        races = []
        for ep in venue.epreuves:
            gender = GENDERS_CODES.get(ep.category, ep.category)
            discipline_key = DISCIPLINE_MAP.get(ep.discipline, ep.discipline)
            discipline_display = DISCIPLINE_DISPLAY.get(ep.discipline, ep.discipline)

            status = ep.status(now)
            races.append(RaceInfo(
                race_id=ep.race_id,
                short_desc=ep.short_desc,
                discipline=discipline_key,
                discipline_display=discipline_display,
                gender=gender,
                start_time=ep.start_time.isoformat(),
                is_past=ep.start_time <= now,
                status=status,
                winner_ibu_id=_winner_ibu_id(ep) if status in ("provisoire", "terminee") else None,
            ))

        # Tri chronologique
        races.sort(key=lambda r: r.start_time)

        # Nom de lieu simplifié si dispo dans le mapping
        raw_location = venue.epreuves[0].location
        location = VENUES_NAMES.get(raw_location, raw_location)

        venues_out.append(VenueInfo(
            event_id=venue.event_id,
            location=location,
            start_date=venue.start_date.isoformat(),
            end_date=venue.end_date.isoformat(),
            races=races,
        ))

    return venues_out


@router.get("/status", response_model=DataStatus)
def get_data_status(
    season: str = Query(None),
    settings: Settings = Depends(get_settings),
    user_id: str = Depends(get_current_user),
):
    """Fraîcheur des données IBU : courses en direct / provisoires, et
    classements IBU (points saison) pas encore à jour de la dernière course."""
    s = season or settings.ibu_season_code
    client = _build_client(settings, s)
    now = datetime.now(timezone.utc)
    races = sorted(client.all_races(), key=lambda e: e.start_time)
    statuses = [ep.status(now) for ep in races]

    live_eps = [ep for ep, st in zip(races, statuses) if st == "en_cours"]
    # Courses homologuées (OFFICIAL — pas juste "terminée" par ancienneté)
    # dans les RECENT_RESULTS_HOURS : bottom sheet "Nouveaux résultats"
    recent_eps = [
        ep for ep, st in zip(races, statuses)
        if st == "terminee" and ep.result_status == "OFFICIAL"
        and now - ep.start_time < timedelta(hours=RECENT_RESULTS_HOURS)
    ]

    live, recent = [], []
    if live_eps or recent_eps:
        # Requête DB seulement autour d'une course (rare) : pronos du joueur
        my_pronos = get_race_pronostics_by_user(user_id, settings, s)
        for ep in live_eps:
            pick = my_pronos.get(ep.race_id)
            live.append(LiveRace(
                race_id=ep.race_id,
                discipline_display=DISCIPLINE_DISPLAY.get(ep.discipline, ep.discipline),
                gender=GENDERS_CODES.get(ep.category, ep.category),
                location=VENUES_NAMES.get(ep.location, ep.location),
                start_time=ep.start_time.isoformat(),
                my_pick_name=_athlete_name(pick) if pick else None,
            ))
        for ep in recent_eps:
            pick = my_pronos.get(ep.race_id)
            winner = _winner_ibu_id(ep)
            recent.append(RecentResult(
                race_id=ep.race_id,
                discipline_display=DISCIPLINE_DISPLAY.get(ep.discipline, ep.discipline),
                gender=GENDERS_CODES.get(ep.category, ep.category),
                location=VENUES_NAMES.get(ep.location, ep.location),
                winner_name=_athlete_name(winner) if winner else None,
                my_pick_name=_athlete_name(pick) if pick else None,
                # Même règle que le calcul des points (score.py) : 10 pts si vainqueur
                my_points=(10 if pick == winner else 0) if pick and winner else None,
            ))

    pending = client.standings_pending()
    if pending:
        # Classements IBU en retard (ou jamais chargés depuis le redémarrage) :
        # on tente un rafraîchissement — l'appel IBU n'a lieu que si le cache
        # n'a pas été rafraîchi depuis LIVE_REFRESH_MINUTES.
        client.load_standings()
        pending = client.standings_pending()
    return DataStatus(
        live=live,
        recent_results=recent,
        live_races=statuses.count("en_cours"),
        provisional_races=statuses.count("provisoire"),
        standings_pending=pending,
    )


@router.get("/{race_id}/results", response_model=list[RaceResult])
def get_race_results(
    race_id: str,
    season: str = Query(None),
    settings: Settings = Depends(get_settings),
    _user_id: str = Depends(get_current_user),
):
    """Retourne les résultats d'une course passée (top 40, top 30 pour la mass start)."""
    client = _build_client(settings, season)
    client.competitions.load_venues()

    # Recherche de l'épreuve
    target = None
    for venue in client.competitions.venues:
        for ep in venue.epreuves:
            if ep.race_id == race_id:
                target = ep
                break
        if target:
            break

    if target is None:
        raise HTTPException(status_code=404, detail="Course introuvable.")

    now = datetime.now(timezone.utc)
    if target.start_time > now:
        raise HTTPException(status_code=400, detail="Cette course n'a pas encore eu lieu.")

    target.load_details()

    if target.results is None or target.results.empty:
        return []

    limit = TOP_LIMIT.get(target.discipline, DEFAULT_TOP)
    # Abandons / non-partants : pas de rang, donc hors classement
    ranked = target.results[target.results["rank"].astype(str).str.isdigit()]
    df = ranked.head(limit)

    results = []
    for _, row in df.iterrows():
        nation = str(row.get("nation", ""))
        results.append(RaceResult(
            rank=int(row.get("rank", 0)),
            name=str(row.get("name", "")),
            ibu_id=str(row.get("ibu_id", "")),
            nation=nation,
            flag=FLAGS.get(nation, "🏳️"),
            points=float(row.get("points", 0) or 0),
            total_time=_text(row.get("total_time")),
            behind=_text(row.get("behind")),
            shootings=_text(row.get("shootings")),
            shooting_total=_text(row.get("shooting_total")),
        ))

    return results
