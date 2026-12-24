"""
Envoi de notifications Web Push (protocole VAPID, via pywebpush).

Chaque appareil abonné a une adresse d'envoi (endpoint) chez le service de
notifications de son navigateur (Google, Apple, Mozilla, Microsoft). On y
envoie un message chiffré que seul l'appareil sait lire ; le service worker
(frontend/public/sw.js) l'affiche.
"""

import json
import logging
from urllib.parse import urlparse

from pywebpush import WebPushException, webpush

from backend.config import Settings
from backend.services.db import delete_push_subscription, get_push_subscriptions

_logger = logging.getLogger("uvicorn.error")

# Services de notification des navigateurs. Le serveur envoie une requête à
# l'adresse fournie par l'appareil : on n'accepte que ces domaines, pour qu'un
# abonnement trafiqué ne puisse pas lui faire appeler n'importe quelle URL.
PUSH_HOST_SUFFIXES = (
    "fcm.googleapis.com",            # Chrome, Edge Android, Opera…
    "push.services.mozilla.com",     # Firefox
    "push.apple.com",                # Safari, iPhone
    "notify.windows.com",            # Edge sur Windows
)

# Le service de notification a oublié l'abonnement (appli désinstallée,
# notifications coupées) : inutile de le garder
_GONE = {404, 410}

# Un message non distribué (téléphone éteint) est abandonné après 12 h
_TTL_SECONDS = 12 * 3600


def is_allowed_endpoint(endpoint: str) -> bool:
    url = urlparse(endpoint)
    host = (url.hostname or "").lower()
    return url.scheme == "https" and any(
        host == suffix or host.endswith("." + suffix) for suffix in PUSH_HOST_SUFFIXES
    )


def push_configured(settings: Settings) -> bool:
    return bool(settings.vapid_public_key and settings.vapid_private_key)


def send_to_user(
    user_id: str, title: str, body: str, settings: Settings,
    url: str = "/", tag: str | None = None,
) -> int:
    """Envoie une notification à tous les appareils du joueur. Retourne le
    nombre d'appareils atteints ; les abonnements expirés sont supprimés."""
    if not push_configured(settings):
        return 0
    payload = json.dumps({"title": title, "body": body, "url": url, "tag": tag}, ensure_ascii=False)
    sent = 0
    for sub in get_push_subscriptions(user_id, settings):
        if not is_allowed_endpoint(sub["endpoint"]):
            continue
        try:
            webpush(
                subscription_info={"endpoint": sub["endpoint"], "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]}},
                data=payload,
                vapid_private_key=settings.vapid_private_key,
                # Nouveau dict à chaque envoi : pywebpush y ajoute "aud" et "exp"
                vapid_claims={"sub": settings.vapid_subject},
                ttl=_TTL_SECONDS,
                timeout=10,
            )
            sent += 1
        except WebPushException as e:
            status = e.response.status_code if e.response is not None else None
            if status in _GONE:
                delete_push_subscription(sub["endpoint"], settings)
            else:
                _logger.warning("Notification non envoyée (HTTP %s) : %s", status, e)
        except Exception:
            _logger.exception("Notification non envoyée")
    return sent
