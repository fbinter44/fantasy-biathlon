"""
Planificateur des notifications push.

Un thread du backend se réveille toutes les CHECK_INTERVAL_SECONDS et demande
à chaque détecteur (DETECTORS) quels évènements ont lieu maintenant : course
dans 1 h, départ, résultats officiels… Les détecteurs ne lisent que le
calendrier IBU (en cache) : la base n'est lue que si un évènement est à
traiter, c'est-à-dire autour des courses. Le reste du temps, aucune requête.

Chaque notification est réservée en base (notifications_sent) avant l'envoi :
jamais deux fois la même, même si deux backends tournent en même temps
pendant un déploiement. Un évènement traité est en plus mémorisé par le
processus (_handled), pour ne pas le revérifier en base à chaque passage.

Activé seulement si NOTIFICATIONS_SCHEDULER=1 (à régler sur Railway
uniquement) : un backend local utilise la même base que la prod et
enverrait sinon de vraies notifications aux joueurs.
"""

import logging
import threading
from dataclasses import dataclass
from datetime import datetime, timezone
from functools import cached_property
from typing import Callable, Iterable

from backend.config import Settings, get_settings
from backend.models.notifications import NotificationPrefs
from backend.services.db import (
    claim_notification, get_all_leagues, get_all_race_pronostics, get_push_recipients,
)
from backend.services.push import push_configured, send_to_user
from core.ibu.client import IBUClient
from utils.sheets import parse_members

_logger = logging.getLogger("uvicorn.error")

CHECK_INTERVAL_SECONDS = 5 * 60
FIRST_CHECK_DELAY_SECONDS = 60  # laisse le préchauffage du démarrage finir


@dataclass(frozen=True)
class Notification:
    user_id: str
    title: str
    body: str
    url: str = "/"
    tag: str | None = None  # même tag = remplace la notification précédente sur l'appareil


class Context:
    """Ce dont un détecteur a besoin pendant un passage. Tout est chargé à la
    première utilisation : un passage sans évènement ne touche pas à la base."""

    def __init__(self, now: datetime, settings: Settings, client: IBUClient):
        self.now = now
        self.settings = settings
        self.client = client

    @cached_property
    def venues(self) -> list:
        """Les week-ends de la saison (calendrier en cache, rafraîchi selon
        les règles habituelles)."""
        self.client.competitions.load_venues()
        return self.client.competitions.venues

    @cached_property
    def races(self) -> list:
        """Toutes les courses de la saison."""
        return [ep for venue in self.venues for ep in venue.epreuves]

    @cached_property
    def recipients(self) -> dict[str, NotificationPrefs]:
        """Joueurs avec au moins un appareil abonné → leurs préférences."""
        rows = get_push_recipients(self.settings)
        return {uid: NotificationPrefs(**(prefs or {})) for uid, prefs in rows.items()}

    @cached_property
    def race_pronos(self) -> dict[str, dict[str, str]]:
        """{user_id: {race_id: ibu_id}} pour la saison."""
        return get_all_race_pronostics(self.settings, self.settings.ibu_season_code)

    @cached_property
    def clubs(self) -> list[tuple[str, set[str]]]:
        """Ski clubs : (nom, membres)."""
        return [
            (league.get("name", ""), set(parse_members(league.get("members", ""))))
            for league in get_all_leagues(self.settings)
        ]

    @cached_property
    def club_members(self) -> set[str]:
        """Joueurs membres d'au moins un ski club."""
        return set().union(*(members for _, members in self.clubs))


@dataclass(frozen=True)
class Event:
    """Un évènement à notifier (ex. "results:<race_id>"). `build` calcule les
    notifications, et c'est lui seul qui lit la base."""
    key: str
    build: Callable[[Context], Iterable[Notification]]


Detector = Callable[[Context], Iterable[Event]]

# None → détecteurs par défaut (backend/services/race_notifications.py et
# recap_notifications.py), chargés à la première utilisation pour éviter un
# import circulaire.
DETECTORS: list[Detector] | None = None

# Évènements déjà traités par ce processus
_handled: set[str] = set()


def _detectors() -> list[Detector]:
    if DETECTORS is not None:
        return DETECTORS
    from backend.services.race_notifications import RACE_DETECTORS
    from backend.services.recap_notifications import RECAP_DETECTORS
    return RACE_DETECTORS + RECAP_DETECTORS


def send_once(key: str, notif: Notification, settings: Settings) -> bool:
    """Envoie la notification si elle n'est pas déjà partie. Réservée avant
    l'envoi : en cas d'échec d'envoi elle est perdue, plutôt qu'envoyée deux fois."""
    if not claim_notification(key, notif.user_id, settings):
        return False
    send_to_user(notif.user_id, notif.title, notif.body, settings, url=notif.url, tag=notif.tag)
    return True


def run_once(now: datetime | None = None, settings: Settings | None = None) -> int:
    """Un passage : retourne le nombre de notifications envoyées."""
    settings = settings or get_settings()
    detectors = _detectors()
    if not detectors or not push_configured(settings):
        return 0
    ctx = Context(
        now=now or datetime.now(timezone.utc),
        settings=settings,
        client=IBUClient(season_code=settings.ibu_season_code),
    )

    events: list[Event] = []
    for detector in detectors:
        try:
            events.extend(e for e in detector(ctx) if e.key not in _handled)
        except Exception:
            # Un détecteur en panne ne doit pas bloquer les autres
            _logger.exception("🔔 Détecteur %s en échec", getattr(detector, "__name__", detector))
    if not events:
        return 0

    sent = 0
    for event in events:
        try:
            for notif in event.build(ctx):
                if notif.user_id in ctx.recipients and send_once(event.key, notif, settings):
                    sent += 1
            _handled.add(event.key)
        except Exception:
            # Repris au passage suivant ; les notifications déjà parties sont réservées
            _logger.exception("🔔 Évènement %s en échec", event.key)
    if sent:
        _logger.info("🔔 %d notification(s) envoyée(s)", sent)
    return sent


_stop = threading.Event()


def _loop() -> None:
    if _stop.wait(FIRST_CHECK_DELAY_SECONDS):
        return
    while True:
        try:
            run_once()
        except Exception:
            _logger.exception("🔔 Passage du planificateur en échec (nouvel essai au prochain passage)")
        if _stop.wait(CHECK_INTERVAL_SECONDS):
            return


def start() -> None:
    _stop.clear()
    threading.Thread(target=_loop, name="notifier", daemon=True).start()
    _logger.info("🔔 Planificateur des notifications démarré (toutes les %d min)", CHECK_INTERVAL_SECONDS // 60)


def stop() -> None:
    _stop.set()
