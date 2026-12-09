"""
Appels HTTP vers l'API IBU (bw.biathlonresults.com), avec deux protections :

- un timeout : si l'IBU rame (typiquement pendant une course, quand son API
  est la plus sollicitée), la requête de l'utilisateur ne reste pas bloquée
  — l'appelant se rabat sur son cache ;
- une pause après échec : une URL qui vient d'échouer n'est pas retentée
  pendant FAILURE_BACKOFF_SECONDS, pour que chaque visite ne paie pas à
  nouveau le timeout tant que l'IBU est indisponible.
"""

import logging
import threading
import time

import requests

logger = logging.getLogger(__name__)

TIMEOUT_SECONDS = 10
FAILURE_BACKOFF_SECONDS = 5 * 60

_failed_until: dict[str, float] = {}
_lock = threading.Lock()


def fetch_json(url: str):
    """JSON de l'URL, ou None en cas d'échec (timeout, erreur HTTP, réponse
    invalide, ou URL en pause après un échec récent)."""
    now = time.monotonic()
    with _lock:
        if _failed_until.get(url, 0) > now:
            return None

    try:
        response = requests.get(url, timeout=TIMEOUT_SECONDS)
        response.raise_for_status()
        data = response.json()
    except (requests.RequestException, ValueError) as exc:
        logger.warning("Appel IBU en échec (%s) : %s", exc.__class__.__name__, url)
        with _lock:
            _failed_until[url] = time.monotonic() + FAILURE_BACKOFF_SECONDS
        return None

    with _lock:
        _failed_until.pop(url, None)
    return data
