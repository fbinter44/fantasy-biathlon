"""Tests unitaires de l'envoi des notifications push (backend/services/push.py)."""

from types import SimpleNamespace

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from pywebpush import WebPushException

from backend.config import Settings
from backend.services import push


def _key_pair() -> tuple[str, str]:
    """Paire VAPID au format de `npx web-push generate-vapid-keys` (privée, publique)."""
    key = ec.generate_private_key(ec.SECP256R1())
    private = push._b64url_encode(key.private_numbers().private_value.to_bytes(32, "big"))
    public = push._b64url_encode(key.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint,
    ))
    return private, public


PRIVATE, PUBLIC = _key_pair()
SETTINGS = SimpleNamespace(vapid_public_key=PUBLIC, vapid_private_key=PRIVATE, vapid_subject="mailto:test@example.com")


def test_valid_key_pair():
    assert len(PRIVATE) == 43 and len(PUBLIC) == 87
    assert push.vapid_problem(SETTINGS) is None


def test_swapped_keys_are_detected():
    problem = push.vapid_problem(SimpleNamespace(vapid_public_key=PRIVATE, vapid_private_key=PUBLIC))
    assert "inversées" in problem


def test_keys_from_two_pairs_are_detected():
    other_private, _ = _key_pair()
    problem = push.vapid_problem(SimpleNamespace(vapid_public_key=PUBLIC, vapid_private_key=other_private))
    assert "même paire" in problem


def test_badly_copied_key_is_detected():
    problem = push.vapid_problem(SimpleNamespace(vapid_public_key=PUBLIC, vapid_private_key=PRIVATE[:-3]))
    assert "43" in problem


def test_quotes_and_spaces_around_keys_are_ignored():
    settings = Settings(vapid_private_key=f' "{PRIVATE}" \n', vapid_public_key=f"'{PUBLIC}' ")
    assert settings.vapid_private_key == PRIVATE and settings.vapid_public_key == PUBLIC


@pytest.mark.parametrize("endpoint", [
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://web.push.apple.com/QH-abc",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
])
def test_known_push_services_are_allowed(endpoint):
    assert push.is_allowed_endpoint(endpoint)


@pytest.mark.parametrize("endpoint", [
    "http://fcm.googleapis.com/fcm/send/abc",        # pas en https
    "https://evil.example.com/fcm.googleapis.com",   # domaine dans le chemin
    "https://fcm.googleapis.com.evil.com/abc",       # domaine en préfixe
    "https://localhost:8000/admin",
    "https://169.254.169.254/latest/meta-data",
    "not a url",
])
def test_other_endpoints_are_refused(endpoint):
    assert not push.is_allowed_endpoint(endpoint)


def _subs(*endpoints):
    return [{"endpoint": e, "p256dh": "k", "auth": "a"} for e in endpoints]


def test_expired_subscription_is_deleted(monkeypatch):
    ok, gone = "https://fcm.googleapis.com/ok", "https://fcm.googleapis.com/gone"
    monkeypatch.setattr(push, "get_push_subscriptions", lambda user_id, settings: _subs(ok, gone))
    deleted = []
    monkeypatch.setattr(push, "delete_push_subscription", lambda endpoint, settings: deleted.append(endpoint))

    def fake_webpush(subscription_info, **kwargs):
        assert kwargs["vapid_claims"] == {"sub": "mailto:test@example.com"}
        if subscription_info["endpoint"] == gone:
            raise WebPushException("Gone", response=SimpleNamespace(status_code=410))

    monkeypatch.setattr(push, "webpush", fake_webpush)
    assert push.send_to_user("u1", "Titre", "Texte", SETTINGS) == 1
    assert deleted == [gone]


def test_temporary_error_keeps_subscription(monkeypatch):
    monkeypatch.setattr(push, "get_push_subscriptions", lambda user_id, settings: _subs("https://fcm.googleapis.com/x"))
    monkeypatch.setattr(push, "delete_push_subscription", lambda *a, **k: pytest.fail("ne doit pas supprimer"))

    def fake_webpush(**kwargs):
        raise WebPushException("Server error", response=SimpleNamespace(status_code=500))

    monkeypatch.setattr(push, "webpush", lambda subscription_info, **kwargs: fake_webpush(**kwargs))
    assert push.send_to_user("u1", "Titre", "Texte", SETTINGS) == 0


def test_nothing_sent_without_vapid_keys(monkeypatch):
    monkeypatch.setattr(push, "get_push_subscriptions", lambda *a: pytest.fail("ne doit pas lire la base"))
    assert push.send_to_user("u1", "T", "B", SimpleNamespace(vapid_public_key="", vapid_private_key="")) == 0
