"""
Cache du classement de priorité des athlètes (backend/routers/athletes.py) :
frais → servi tel quel ; périmé → servi + recalculé en arrière-plan ;
absent → calculé tout de suite.
"""

import pickle
import threading
from datetime import datetime, timedelta, timezone

import pytest

from backend.routers import athletes

OLD = ({"old_top"}, {"old_participant"})
NEW = ({"new_top"}, {"new_participant"})


@pytest.fixture
def cache_file(tmp_path, monkeypatch):
    path = tmp_path / "priority.pkl"
    monkeypatch.setattr(athletes, "cache_path", lambda *_: str(path))
    monkeypatch.setattr(athletes, "IBUClient", lambda **_: None)
    return path


@pytest.fixture
def compute(monkeypatch):
    calls = []

    def fake_compute(season, client):
        calls.append(season)
        return NEW

    monkeypatch.setattr(athletes, "_compute_priority_ibu_ids", fake_compute)
    return calls


def _write(path, data, age: timedelta):
    with open(path, "wb") as f:
        pickle.dump({"data": data, "timestamp": datetime.now(timezone.utc) - age}, f)


def _wait_background_threads():
    for t in threading.enumerate():
        if t.name.startswith("athletes-priority-"):
            t.join(timeout=5)


def test_absent_cache_is_computed_immediately(cache_file, compute):
    assert athletes._priority_ibu_ids("2627") == NEW
    assert compute == ["2627"]
    assert cache_file.exists()


def test_fresh_cache_is_served_without_recompute(cache_file, compute):
    _write(cache_file, OLD, age=timedelta(hours=1))
    assert athletes._priority_ibu_ids("2627") == OLD
    _wait_background_threads()
    assert compute == []


def test_stale_cache_is_served_then_refreshed_in_background(cache_file, compute):
    _write(cache_file, OLD, age=timedelta(hours=25))
    # Le joueur reçoit tout de suite l'ancienne version…
    assert athletes._priority_ibu_ids("2627") == OLD
    _wait_background_threads()
    # … et le recalcul a mis le cache à jour pour les suivants
    assert compute == ["2627"]
    assert athletes._priority_ibu_ids("2627") == NEW


def test_no_second_background_refresh_while_one_is_running(cache_file, compute):
    _write(cache_file, OLD, age=timedelta(hours=25))
    athletes._priority_lock.acquire()  # simule un recalcul déjà en cours
    try:
        assert athletes._priority_ibu_ids("2627") == OLD
    finally:
        athletes._priority_lock.release()
    _wait_background_threads()
    assert compute == []


def test_lock_is_released_after_a_failed_background_refresh(cache_file, monkeypatch):
    _write(cache_file, OLD, age=timedelta(hours=25))
    monkeypatch.setattr(athletes, "_compute_priority_ibu_ids", lambda *_: (_ for _ in ()).throw(RuntimeError("IBU down")))
    assert athletes._priority_ibu_ids("2627") == OLD
    _wait_background_threads()
    assert not athletes._priority_lock.locked()
