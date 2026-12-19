"""
Routes athlètes — données statiques issues de biathletes_data/athletes_info.json.

GET /athletes              → liste complète, actuels en tête (voir _priority_ibu_ids)
GET /athletes/{ibu_id}     → un athlète
GET /athletes?gender=M|W   → filtré par genre
"""

import logging
import os
import pickle
import threading
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from typing import Optional

from backend.config import Settings, get_settings
from core.ibu.client import IBUClient
from utils.biathlon_data import ATHLETES_BY_IBUID, FLAGS, NB_VENUES_BY_SEASON, athlete_label, previous_season_code
from utils.cache_helpers import CACHE_ATHLETES_DIR, cache_path, save_pickle_atomic

router = APIRouter(prefix="/athletes", tags=["athletes"])
logger = logging.getLogger(__name__)

_STANDINGS_ATTRS = ("general", "sprint", "pursuit", "individual", "mass_start")


class AthleteResponse(BaseModel):
    ibu_id: str
    family_name: str
    given_name: str
    nation: str
    flag: str
    gender: str   # "M" | "W"
    label: str    # ex: "🇫🇷 Fillon Maillet Quentin"
    is_active: bool = False  # a couru en saison courante ou précédente


def _compute_priority_ibu_ids(season: str, client: IBUClient) -> tuple[set[str], set[str]]:
    """
    Deux niveaux de priorité pour faire remonter les biathlètes plausibles en
    tête des listes déroulantes de pronostics, plutôt que les ~11 000
    licenciés IBU de toute l'histoire (dont beaucoup de retraités) :
      1) top_ids : top 20 des standings — l'élite, la plus probable
      2) participant_ids : tous les participants aux courses de la saison —
         le peloton complet, plus large que le seul top 20
    Sur la saison courante ET la précédente, pour ne jamais avoir un résultat
    vide pendant la trêve, avant que la nouvelle saison n'ait produit de
    données. Coûteux (relit tous les résultats de courses de 2 saisons) —
    mis en cache 24h par _priority_ibu_ids.
    """
    top_ids: set[str] = set()
    participant_ids: set[str] = set()

    seasons_to_scan = [season]
    prev = previous_season_code(season)
    # La saison précédente n'est pas toujours connue (ex. tout début de
    # l'historique disponible) — on l'ignore plutôt que de planter.
    if prev != season and prev in NB_VENUES_BY_SEASON:
        seasons_to_scan.append(prev)

    for s in seasons_to_scan:
        c = client if s == season else IBUClient(season_code=s)

        men_st, women_st = c.load_standings()
        for standings_obj in (men_st, women_st):
            for attr in _STANDINGS_ATTRS:
                df = getattr(standings_obj, attr, None)
                if df is not None and not df.empty:
                    top_ids.update(df["id"].tolist())

        c.competitions.load_venues_results()
        for venue in c.competitions.venues:
            for ep in venue.epreuves:
                if ep.results is not None and not ep.results.empty:
                    participant_ids.update(ep.results["ibu_id"].tolist())

    return top_ids, participant_ids


# Le classement de priorité ne bouge qu'à l'arrivée de nouveaux biathlètes sur
# le circuit : un recalcul par jour suffit. (Il suivait auparavant la moindre
# évolution des données IBU — statut de course, résultat provisoire… — et
# chaque recalcul à froid, après un déploiement, prenait ~10s.)
PRIORITY_TTL = timedelta(hours=24)
# Les listes H et F sont demandées en même temps par la page de pronos : sans
# verrou, les deux requêtes faisaient chacune le même calcul en parallèle.
_priority_lock = threading.Lock()


PriorityIds = tuple[set[str], set[str]]


def _read_priority(path: str) -> tuple[PriorityIds | None, bool]:
    """(données en cache ou None, encore fraîches ?)"""
    if not os.path.exists(path):
        return None, False
    try:
        with open(path, "rb") as f:
            cached = pickle.load(f)
        return cached["data"], datetime.now(timezone.utc) - cached["timestamp"] < PRIORITY_TTL
    except Exception:  # fichier illisible ou ancien format → recalcul
        return None, False


def _refresh_priority(season: str, path: str) -> PriorityIds:
    data = _compute_priority_ibu_ids(season, IBUClient(season_code=season))
    save_pickle_atomic(path, {"data": data, "timestamp": datetime.now(timezone.utc)})
    return data


def _refresh_in_background(season: str, path: str) -> None:
    # Verrou pris sans attendre : si un recalcul tourne déjà, on n'en lance pas un 2e
    if not _priority_lock.acquire(blocking=False):
        return

    def run():
        try:
            _refresh_priority(season, path)
        except Exception:
            logger.exception("Recalcul en arrière-plan de la priorité des athlètes en échec")
        finally:
            _priority_lock.release()

    threading.Thread(target=run, name=f"athletes-priority-{season}", daemon=True).start()


def _priority_ibu_ids(season: str) -> PriorityIds:
    """
    Classement de priorité, servi depuis le cache disque :
      - frais (< 24h) → servi tel quel ;
      - périmé → servi quand même, et recalculé en arrière-plan : aucun joueur
        n'attend les ~10s du recalcul quotidien ;
      - absent (cache vidé par un déploiement) → calculé tout de suite. Le
        préchauffage au démarrage (main.py) le fait normalement avant tout le monde.
    """
    path = cache_path(CACHE_ATHLETES_DIR, f"priority_ibu_ids_{season}.pkl")
    data, fresh = _read_priority(path)
    if data is not None:
        if not fresh:
            _refresh_in_background(season, path)
        return data
    with _priority_lock:
        # Une autre requête a pu finir le calcul pendant qu'on attendait le verrou
        data, _ = _read_priority(path)
        if data is not None:
            return data
        return _refresh_priority(season, path)


def warm_up(season: str) -> None:
    """Précalcule le classement de priorité (appelé au démarrage du serveur)."""
    _priority_ibu_ids(season)


def _to_response(ibu_id: str, info: dict, is_active: bool = False) -> AthleteResponse:
    return AthleteResponse(
        ibu_id=ibu_id,
        family_name=info["FamilyName"],
        given_name=info["GivenName"],
        nation=info["NAT"],
        flag=FLAGS.get(info["NAT"], "🏳️"),
        gender=info["GenderId"],
        label=athlete_label(ibu_id),
        is_active=is_active,
    )


@router.get("", response_model=list[AthleteResponse])
def list_athletes(
    gender: Optional[str] = Query(None, pattern="^[MW]$"),
    season: str = Query(None),
    settings: Settings = Depends(get_settings),
):
    s = season or settings.ibu_season_code
    top_ids, participant_ids = _priority_ibu_ids(s)

    def _priority(ibu_id: str) -> int:
        if ibu_id in top_ids:
            return 0
        if ibu_id in participant_ids:
            return 1
        return 2

    ranked = [
        (_priority(ibu_id), _to_response(ibu_id, info, _priority(ibu_id) < 2))
        for ibu_id, info in ATHLETES_BY_IBUID.items()
        if gender is None or info["GenderId"] == gender
    ]
    # Top standings, puis participants de la saison, puis le reste — alphabétique dans chaque groupe
    ranked.sort(key=lambda pair: (pair[0], pair[1].family_name))
    return [a for _, a in ranked]


@router.get("/{ibu_id}", response_model=AthleteResponse)
def get_athlete(
    ibu_id: str,
    season: str = Query(None),
    settings: Settings = Depends(get_settings),
):
    info = ATHLETES_BY_IBUID.get(ibu_id)
    if not info:
        raise HTTPException(status_code=404, detail="Athlète introuvable.")
    s = season or settings.ibu_season_code
    top_ids, participant_ids = _priority_ibu_ids(s)
    return _to_response(ibu_id, info, ibu_id in top_ids or ibu_id in participant_ids)
