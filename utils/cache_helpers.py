import logging
import os
import pickle
import tempfile
import time
from datetime import datetime, timedelta, timezone

logger = logging.getLogger(__name__)


CACHE_VENUES_DIR = "cache/cache_venues"
CACHE_RESULTS_DIR = "cache/cache_results"
CACHE_STANDINGS_DIR = "cache/cache_standings"
CACHE_CLASSEMENT_DIR = "cache/cache_classement"
CACHE_ATHLETES_DIR = "cache/cache_athletes"

# Pendant un week-end de courses : fréquence des appels IBU tant qu'une course
# n'est pas OFFICIAL (calendrier/statuts, résultats provisoires, classements
# généraux), et durée max de ce suivi : résultats/statuts d'une course après
# son départ, classements IBU après la dernière course.
LIVE_REFRESH_MINUTES = 15
EMPTY_RESULTS_RETRY_MINUTES = 5  # course finie mais résultats pas encore publiés
RESULTS_WINDOW_HOURS = 8
STANDINGS_WINDOW_HOURS = 6
# Dans les RACE_SOON_HOURS avant une course, horaires revérifiés toutes les
# RACE_SOON_REFRESH_MINUTES : un départ avancé ou retardé par l'IBU doit être
# connu à temps (rappel "départ dans 1 h", verrouillage des pronos course).
RACE_SOON_HOURS = 24
RACE_SOON_REFRESH_MINUTES = 60


def cache_path(dir, file):
    os.makedirs(dir, exist_ok=True)
    return os.path.join(dir, file)


def save_pickle_atomic(path: str, data, *, max_attempts: int = 5) -> None:
    """
    Écrit un fichier pickle de façon atomique : on écrit dans un fichier
    temporaire puis on le renomme sur la cible (os.replace, atomique sur
    Windows comme sur POSIX). Évite qu'une lecture concurrente tombe sur un
    fichier à moitié écrit si deux requêtes rafraîchissent le même cache en
    même temps.

    Sous Windows, ce renommage peut échouer par intermittence (PermissionError)
    si un autre thread a le fichier cible ouvert en lecture au même instant
    (chaque requête FastAPI tourne dans son propre thread) — on retente
    quelques fois avant d'abandonner. Le cache est un confort de performance,
    pas une donnée critique : en cas d'échec persistant, on log et on
    abandonne sans faire planter l'appelant (la donnée fraîchement calculée
    reste utilisable pour la requête en cours, seule la mise en cache échoue).
    """
    directory = os.path.dirname(path) or "."
    fd, tmp_path = tempfile.mkstemp(dir=directory, prefix=".tmp-", suffix=".pkl")
    try:
        with os.fdopen(fd, "wb") as f:
            pickle.dump(data, f)

        for attempt in range(max_attempts):
            try:
                os.replace(tmp_path, path)
                return
            except PermissionError:
                if attempt == max_attempts - 1:
                    logger.warning("Écriture du cache abandonnée après %d tentatives : %s", max_attempts, path)
                    return
                time.sleep(0.05 * (attempt + 1))
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)


def should_refresh_after_race(
    reference_time,
    cache_timestamp,
    grace_hours: float = 5,
    retry_interval_hours: float = 0.5,
    retry_window_hours: float = 24,
) -> bool:
    """
    Règle de fraîcheur partagée par les caches dérivés des résultats IBU
    (standings, résultats de course, classement fantasy calculé). `reference_time`
    est soit l'heure de la dernière course terminée (cache saison), soit l'heure
    de départ d'une course précise (cache par course).

    - Pas de refresh avant `grace_hours` après `reference_time` (le temps que
      l'IBU publie les résultats officiels).
    - Passé ce délai, premier refresh si le cache est absent ou antérieur à
      `reference_time`.
    - Ensuite, nouvelles tentatives périodiques (toutes les `retry_interval_hours`)
      pendant une fenêtre de `retry_window_hours` après `reference_time` — pour
      absorber une publication tardive (jury, contrôle antidopage, retard
      technique) au lieu de se figer sur un résultat incomplet récupéré au
      tout premier essai.
    - Passé cette fenêtre, on considère les résultats définitifs et on arrête
      de retenter (jusqu'à la course suivante).
    """
    if reference_time is None:
        return False

    now = datetime.now(timezone.utc)
    if now < reference_time + timedelta(hours=grace_hours):
        return False

    if cache_timestamp is None:
        return True

    if cache_timestamp < reference_time:
        return True

    if now < reference_time + timedelta(hours=retry_window_hours):
        return now >= cache_timestamp + timedelta(hours=retry_interval_hours)

    return False


def should_refresh_calendar(
    venue_start,
    cache_timestamp,
    refresh_interval_hours: float = 24,
    live_races: bool = False,
    live_interval_minutes: float = LIVE_REFRESH_MINUTES,
    race_soon: bool = False,
    soon_interval_minutes: float = RACE_SOON_REFRESH_MINUTES,
) -> bool:
    """
    Fraîcheur du calendrier d'une venue (liste de courses + horaires + statuts
    IBU IsLive / ScheduleStatus / ResultStatus).

    - `live_races` (au moins une course partie depuis moins de
      RESULTS_WINDOW_HOURS et pas
      encore OFFICIAL) → refresh fréquent (toutes les `live_interval_minutes`) :
      c'est le calendrier qui porte le statut "en direct / provisoire /
      officiel" de chaque course.
    - `race_soon` (une course part dans les RACE_SOON_HOURS) → refresh toutes
      les `soon_interval_minutes`, y compris entre deux courses d'un même
      week-end (venue déjà commencée).
    - Venue déjà passée (et plus aucune course active ni imminente) → jamais de refresh.
    - Venue à venir → refresh périodique (toutes les `refresh_interval_hours`)
      pour absorber un ajustement d'horaire annoncé par l'IBU.
    """
    now = datetime.now(timezone.utc)

    if live_races:
        return cache_timestamp is None or now >= cache_timestamp + timedelta(minutes=live_interval_minutes)

    if race_soon:
        return cache_timestamp is None or now >= cache_timestamp + timedelta(minutes=soon_interval_minutes)

    if venue_start is not None and now >= venue_start:
        return False

    if cache_timestamp is None:
        return True

    return now >= cache_timestamp + timedelta(hours=refresh_interval_hours)


def should_refresh_race_results(
    start_time,
    is_running: bool,
    result_status,
    cache_timestamp,
    cached_status,
    interval_minutes: float = LIVE_REFRESH_MINUTES,
    window_hours: float = RESULTS_WINDOW_HOURS,
    cache_empty: bool = False,
    empty_interval_minutes: float = EMPTY_RESULTS_RETRY_MINUTES,
) -> bool:
    """
    Fraîcheur des résultats d'une course, pilotée par les statuts IBU du
    calendrier plutôt que par un délai fixe :

    - course pas partie, ou encore en cours (IsLive ET ScheduleStatus !=
      FINISHED — IsLive reste à true après l'arrivée) → pas d'appel : pas
      encore de classement à récupérer ;
    - pas de cache (ou cache antérieur au départ) → appel immédiat ;
    - cache récupéré alors que la course était déjà OFFICIAL → figé ;
    - la course vient de passer OFFICIAL mais le cache date d'avant → appel
      immédiat (résultat définitif) ;
    - sinon (résultats provisoires) → nouvel appel toutes les
      `interval_minutes`, pendant `window_hours` après le départ au maximum ;
      toutes les `empty_interval_minutes` tant qu'aucun résultat n'est encore
      publié (`cache_empty`) — l'endpoint Results renvoie encore la liste de
      départ un moment après l'arrivée.
    """
    now = datetime.now(timezone.utc)

    if start_time is None or now < start_time or is_running:
        return False

    if cache_timestamp is None or cache_timestamp < start_time:
        return True

    if cached_status == "OFFICIAL":
        return False

    if result_status == "OFFICIAL":
        return True

    if now >= start_time + timedelta(hours=window_hours):
        return False

    interval = empty_interval_minutes if cache_empty else interval_minutes
    return now >= cache_timestamp + timedelta(minutes=interval)
