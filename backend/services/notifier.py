"""
Planificateur des notifications push.

Un thread du backend se réveille toutes les CHECK_INTERVAL_SECONDS et demande
à chaque détecteur (DETECTORS) quelles notifications envoyer maintenant :
course imminente, résultats publiés… Chaque notification est réservée en
base (notifications_sent) avant l'envoi : jamais deux fois la même, même si
deux backends tournent en même temps pendant un déploiement.

Activé seulement si NOTIFICATIONS_SCHEDULER=1 (à régler sur Railway
uniquement) : un backend local utilise la même base que la prod et
enverrait sinon de vraies notifications aux joueurs.
"""

import logging
import threading
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Callable, Iterable

from backend.config import Settings, get_settings
from backend.models.notifications import NotificationPrefs
from backend.services.db import claim_notification, get_push_recipients
from backend.services.push import push_configured, send_to_user
from core.ibu.client import IBUClient

_logger = logging.getLogger("uvicorn.error")

CHECK_INTERVAL_SECONDS = 5 * 60
FIRST_CHECK_DELAY_SECONDS = 60  # laisse le préchauffage du démarrage finir


@dataclass(frozen=True)
class Notification:
    key: str        # évènement, identique pour tous les joueurs (ex. "results:<race_id>")
    user_id: str
    title: str
    body: str
    url: str = "/"
    tag: str | None = None  # même tag = remplace la notification précédente sur l'appareil


@dataclass
class Context:
    """Ce dont un détecteur a besoin, chargé une fois par passage."""
    now: datetime
    settings: Settings
    client: IBUClient
    recipients: dict[str, NotificationPrefs]  # joueurs avec un appareil abonné


Detector = Callable[[Context], Iterable[Notification]]

# Détecteurs branchés à l'étape 4 (rappel avant course, départ, résultats…)
DETECTORS: list[Detector] = []


def send_once(notif: Notification, settings: Settings) -> bool:
    """Envoie la notification si elle n'est pas déjà partie. Réservée avant
    l'envoi : en cas d'échec d'envoi elle est perdue, plutôt qu'envoyée deux fois."""
    if not claim_notification(notif.key, notif.user_id, settings):
        return False
    send_to_user(notif.user_id, notif.title, notif.body, settings, url=notif.url, tag=notif.tag)
    return True


def run_once(now: datetime | None = None, settings: Settings | None = None) -> int:
    """Un passage : retourne le nombre de notifications envoyées."""
    settings = settings or get_settings()
    if not DETECTORS or not push_configured(settings):
        return 0
    rows = get_push_recipients(settings)
    if not rows:
        return 0
    ctx = Context(
        now=now or datetime.now(timezone.utc),
        settings=settings,
        client=IBUClient(season_code=settings.ibu_season_code),
        recipients={uid: NotificationPrefs(**(prefs or {})) for uid, prefs in rows.items()},
    )
    sent = 0
    for detector in DETECTORS:
        try:
            for notif in detector(ctx):
                if notif.user_id in ctx.recipients and send_once(notif, settings):
                    sent += 1
        except Exception:
            # Un détecteur en panne ne doit pas bloquer les autres
            _logger.exception("🔔 Détecteur %s en échec", getattr(detector, "__name__", detector))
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
