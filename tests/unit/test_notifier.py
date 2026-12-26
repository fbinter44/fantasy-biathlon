"""Tests unitaires du planificateur de notifications (backend/services/notifier.py)."""

from types import SimpleNamespace

import pytest

from backend.services import notifier
from backend.services.notifier import Notification

SETTINGS = SimpleNamespace(ibu_season_code="2627")


@pytest.fixture
def env(monkeypatch):
    """Base et envois simulés : `sent` liste les (user_id, titre) réellement envoyés."""
    claimed, sent = set(), []

    def claim(key, user_id, settings):
        if (key, user_id) in claimed:
            return False
        claimed.add((key, user_id))
        return True

    monkeypatch.setattr(notifier, "claim_notification", claim)
    monkeypatch.setattr(notifier, "send_to_user", lambda user_id, title, body, settings, **kw: sent.append((user_id, title)))
    monkeypatch.setattr(notifier, "push_configured", lambda settings: True)
    monkeypatch.setattr(notifier, "IBUClient", lambda season_code: SimpleNamespace(season=season_code))
    monkeypatch.setattr(notifier, "get_push_recipients", lambda settings: {
        "u1": None,                                                # jamais réglé : valeurs par défaut
        "u2": {"race_reminder": False, "race_start": True, "results": True,
               "weekend_recap": False, "season_deadline": True},
    })
    return SimpleNamespace(sent=sent)


def test_each_notification_is_sent_once(env, monkeypatch):
    def detector(ctx):
        yield Notification("results:R1", "u1", "Résultats", "…")
        yield Notification("results:R1", "u2", "Résultats", "…")

    monkeypatch.setattr(notifier, "DETECTORS", [detector])
    assert notifier.run_once(settings=SETTINGS) == 2
    assert notifier.run_once(settings=SETTINGS) == 0  # passage suivant : déjà envoyées
    assert env.sent == [("u1", "Résultats"), ("u2", "Résultats")]


def test_players_without_device_are_skipped(env, monkeypatch):
    monkeypatch.setattr(notifier, "DETECTORS", [lambda ctx: [Notification("k", "inconnu", "T", "B")]])
    assert notifier.run_once(settings=SETTINGS) == 0
    assert env.sent == []


def test_detectors_get_preferences_with_defaults(env, monkeypatch):
    seen = {}

    def detector(ctx):
        seen.update(ctx.recipients)
        return []

    monkeypatch.setattr(notifier, "DETECTORS", [detector])
    notifier.run_once(settings=SETTINGS)
    assert seen["u1"].race_reminder is True and seen["u1"].race_start is False  # défauts
    assert seen["u2"].race_reminder is False and seen["u2"].race_start is True


def test_broken_detector_does_not_block_others(env, monkeypatch):
    def broken(ctx):
        raise RuntimeError("IBU indisponible")

    monkeypatch.setattr(notifier, "DETECTORS", [broken, lambda ctx: [Notification("k", "u1", "T", "B")]])
    assert notifier.run_once(settings=SETTINGS) == 1


def test_nothing_happens_without_detectors_or_keys(env, monkeypatch):
    monkeypatch.setattr(notifier, "get_push_recipients", lambda settings: pytest.fail("ne doit pas lire la base"))
    monkeypatch.setattr(notifier, "DETECTORS", [])
    assert notifier.run_once(settings=SETTINGS) == 0
    monkeypatch.setattr(notifier, "DETECTORS", [lambda ctx: []])
    monkeypatch.setattr(notifier, "push_configured", lambda settings: False)
    assert notifier.run_once(settings=SETTINGS) == 0
