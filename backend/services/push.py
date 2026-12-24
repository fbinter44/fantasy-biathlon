"""
Envoi de notifications Web Push (protocole VAPID, via pywebpush).

Chaque appareil abonné a une adresse d'envoi (endpoint) chez le service de
notifications de son navigateur (Google, Apple, Mozilla, Microsoft). On y
envoie un message chiffré que seul l'appareil sait lire ; le service worker
(frontend/public/sw.js) l'affiche.
"""

import base64
import binascii
import json
import logging
from functools import lru_cache
from urllib.parse import urlparse

from cryptography.hazmat.primitives import serialization
from py_vapid import Vapid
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


def _b64url_decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


@lru_cache(maxsize=4)
def load_vapid(private_key: str, public_key: str) -> Vapid:
    """Clé VAPID prête à l'emploi. Lève ValueError, avec un message clair pour
    les logs, si les clés sont mal copiées ou ne forment pas une paire
    (format de `npx web-push generate-vapid-keys` : base64url, privée sur 32
    octets = 43 caractères, publique sur 65 octets = 87 caractères)."""
    try:
        raw = _b64url_decode(private_key)
    except (binascii.Error, ValueError):
        raise ValueError("VAPID_PRIVATE_KEY n'est pas une clé base64url valide (caractère en trop ?).") from None
    if len(raw) != 32:
        hint = " C'est la longueur de la clé publique : les deux clés sont inversées ?" if len(private_key) == 87 else ""
        raise ValueError(
            f"VAPID_PRIVATE_KEY fait {len(private_key)} caractères au lieu de 43.{hint}"
        )
    vapid = Vapid.from_raw(private_key.encode())
    derived = _b64url_encode(vapid.public_key.public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint,
    ))
    if derived != public_key.rstrip("="):
        raise ValueError(
            "VAPID_PUBLIC_KEY ne correspond pas à VAPID_PRIVATE_KEY : les deux doivent venir "
            "de la même paire (un seul lancement de generate-vapid-keys)."
        )
    return vapid


def vapid_problem(settings: Settings) -> str | None:
    """Ce qui ne va pas dans les clés VAPID configurées, ou None si tout va bien."""
    if not (settings.vapid_public_key and settings.vapid_private_key):
        return "VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY absentes : notifications désactivées."
    try:
        load_vapid(settings.vapid_private_key, settings.vapid_public_key)
    except ValueError as e:
        return str(e)
    return None


def push_configured(settings: Settings) -> bool:
    """Clés présentes et valides. Sinon le frontend ne propose pas l'abonnement,
    et rien n'est envoyé (le problème est écrit dans les logs au démarrage)."""
    return vapid_problem(settings) is None


def send_to_user(
    user_id: str, title: str, body: str, settings: Settings,
    url: str = "/", tag: str | None = None,
) -> int:
    """Envoie une notification à tous les appareils du joueur. Retourne le
    nombre d'appareils atteints ; les abonnements expirés sont supprimés."""
    if not push_configured(settings):
        return 0
    vapid = load_vapid(settings.vapid_private_key, settings.vapid_public_key)
    payload = json.dumps({"title": title, "body": body, "url": url, "tag": tag}, ensure_ascii=False)
    sent = 0
    for sub in get_push_subscriptions(user_id, settings):
        if not is_allowed_endpoint(sub["endpoint"]):
            continue
        try:
            webpush(
                subscription_info={"endpoint": sub["endpoint"], "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]}},
                data=payload,
                vapid_private_key=vapid,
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
