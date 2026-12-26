"""Tests unitaires du planificateur de notifications (backend/services/notifier.py)."""

from types import SimpleNamespace

import pytest

from backend.services import notifier
from backend.services.notifier import Event, Notification

SETTINGS = SimpleNamespace(ibu_season_code="2627")


@pytest.fixture
def env(monkeypatch):
    """Base et envois simulés : `sent` liste les (user_id, titre) réellement envoyés,
    `db_reads` compte les lectures des abonnés."""
    claimed, sent, db_reads = set(), [], []

    def claim(key, user_id, settings):
        if (key, user_id) in claimed:
            return False
        claimed.add((key, user_id))
        return True

    def recipients(settings):
        db_reads.append(1)
        return {
            "u1": None,                                                # jamais réglé : valeurs par défaut
            "u2": {"race_reminder": False, "race_start": True, "results": True,
                   "weekend_recap": False, "season_deadline": True},
        }

    monkeypatch.setattr(notifier, "_handled", set())
    monkeypatch.setattr(notifier, "claim_notification", claim)
    monkeypatch.setattr(notifier, "send_to_user", lambda user_id, title, body, settings, **kw: sent.append((user_id, title)))
    monkeypatch.setattr(notifier, "push_configured", lambda settings: True)
    monkeypatch.setattr(notifier, "IBUClient", lambda season_code: SimpleNamespace(season=season_code))
    monkeypatch.setattr(notifier, "get_push_recipients", recipients)
    return SimpleNamespace(sent=sent, claimed=claimed, db_reads=db_reads)


def _event(key, *user_ids):
    return Event(key, lambda ctx: [Notification(uid, key, "…") for uid in user_ids])


def test_each_notification_is_sent_once(env, monkeypatch):
    monkeypatch.setattr(notifier, "DETECTORS", [lambda ctx: [_event("results:R1", "u1", "u2")]])
    assert notifier.run_once(settings=SETTINGS) == 2
    assert notifier.run_once(settings=SETTINGS) == 0  # passage suivant : déjà traité
    assert env.sent == [("u1", "results:R1"), ("u2", "results:R1")]


def test_handled_event_does_not_touch_the_database_again(env, monkeypatch):
    monkeypatch.setattr(notifier, "DETECTORS", [lambda ctx: [_event("results:R1", "u1")]])
    notifier.run_once(settings=SETTINGS)
    notifier.run_once(settings=SETTINGS)
    assert len(env.db_reads) == 1


def test_restart_does_not_send_twice(env, monkeypatch):
    """Nouveau processus (déploiement) : la mémoire est vide mais la base a la réservation."""
    monkeypatch.setattr(notifier, "DETECTORS", [lambda ctx: [_event("results:R1", "u1")]])
    notifier.run_once(settings=SETTINGS)
    monkeypatch.setattr(notifier, "_handled", set())
    assert notifier.run_once(settings=SETTINGS) == 0
    assert env.sent == [("u1", "results:R1")]


def test_no_event_means_no_database_read(env, monkeypatch):
    monkeypatch.setattr(notifier, "get_push_recipients", lambda settings: pytest.fail("ne doit pas lire la base"))
    monkeypatch.setattr(notifier, "DETECTORS", [lambda ctx: []])
    assert notifier.run_once(settings=SETTINGS) == 0


def test_players_without_device_are_skipped(env, monkeypatch):
    monkeypatch.setattr(notifier, "DETECTORS", [lambda ctx: [_event("k", "inconnu")]])
    assert notifier.run_once(settings=SETTINGS) == 0
    assert env.sent == [] and env.claimed == set()


def test_builders_get_preferences_with_defaults(env, monkeypatch):
    seen = {}

    def build(ctx):
        seen.update(ctx.recipients)
        return []

    monkeypatch.setattr(notifier, "DETECTORS", [lambda ctx: [Event("k", build)]])
    notifier.run_once(settings=SETTINGS)
    assert seen["u1"].race_reminder is True and seen["u1"].race_start is False  # défauts
    assert seen["u2"].race_reminder is False and seen["u2"].race_start is True


def test_broken_detector_does_not_block_others(env, monkeypatch):
    def broken(ctx):
        raise RuntimeError("IBU indisponible")

    monkeypatch.setattr(notifier, "DETECTORS", [broken, lambda ctx: [_event("k", "u1")]])
    assert notifier.run_once(settings=SETTINGS) == 1


def test_failed_event_is_retried_next_pass(env, monkeypatch):
    calls = []

    def build(ctx):
        calls.append(1)
        if len(calls) == 1:
            raise RuntimeError("base indisponible")
        return [Notification("u1", "T", "B")]

    monkeypatch.setattr(notifier, "DETECTORS", [lambda ctx: [Event("k", build)]])
    assert notifier.run_once(settings=SETTINGS) == 0
    assert notifier.run_once(settings=SETTINGS) == 1


def test_nothing_happens_without_detectors_or_keys(env, monkeypatch):
    monkeypatch.setattr(notifier, "get_push_recipients", lambda settings: pytest.fail("ne doit pas lire la base"))
    monkeypatch.setattr(notifier, "DETECTORS", [])
    assert notifier.run_once(settings=SETTINGS) == 0
    monkeypatch.setattr(notifier, "DETECTORS", [lambda ctx: [_event("k", "u1")]])
    monkeypatch.setattr(notifier, "push_configured", lambda settings: False)
    assert notifier.run_once(settings=SETTINGS) == 0


def test_default_detectors(monkeypatch):
    from backend.services.race_notifications import RACE_DETECTORS
    from backend.services.recap_notifications import RECAP_DETECTORS
    monkeypatch.setattr(notifier, "DETECTORS", None)
    assert notifier._detectors() == RACE_DETECTORS + RECAP_DETECTORS
