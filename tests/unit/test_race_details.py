"""Tests unitaires du chargement des temps et du tir (Epreuve.load_details)."""

from datetime import datetime, timedelta, timezone

import pandas as pd
import pytest

from core.ibu import competitions_api
from core.ibu.competitions_api import DETAIL_COLUMNS, RESULT_COLUMNS, Epreuve
from utils.cache_helpers import save_pickle_atomic

START = datetime.now(timezone.utc) - timedelta(days=7)

PAYLOAD = {
    "IsResult": True,
    "Results": [
        {"Rank": "1", "Name": "A", "IBUId": "IBU1", "Nat": "FRA", "WC": "90",
         "TotalTime": "32:15.3", "Behind": "0.0", "Shootings": "0+0+0+0", "ShootingTotal": "0"},
        {"Rank": "2", "Name": "B", "IBUId": "IBU2", "Nat": "NOR", "WC": "75",
         "TotalTime": "32:26.0", "Behind": "+10.7", "Shootings": "0+0+1+0", "ShootingTotal": "1"},
    ],
}


@pytest.fixture
def race(tmp_path, monkeypatch):
    """Course officielle dont le cache date d'avant l'ajout des temps et du tir."""
    monkeypatch.setattr(competitions_api, "CACHE_RESULTS_DIR", str(tmp_path))
    monkeypatch.chdir(tmp_path)
    ep = Epreuve("RACE", "Mass Start", "MS", "SW", "Le Grand Bornand",
                 START.isoformat(), None, result_status="OFFICIAL")
    save_pickle_atomic(ep.cache_path, {
        "results": pd.DataFrame([["1", "A", "IBU1", "FRA", "90"]], columns=RESULT_COLUMNS),
        "timestamp": START + timedelta(hours=2),
        "result_status": "OFFICIAL",
    })
    return ep


def test_old_cache_is_reloaded_only_once(race, monkeypatch):
    calls = []
    monkeypatch.setattr(competitions_api, "fetch_json", lambda url: calls.append(url) or PAYLOAD)
    race.load_details()
    race.load_details()
    assert len(calls) == 1
    assert list(race.results["behind"]) == ["0.0", "+10.7"]
    assert list(race.results["shootings"]) == ["0+0+0+0", "0+0+1+0"]


def test_load_results_alone_does_not_reload_old_cache(race, monkeypatch):
    monkeypatch.setattr(competitions_api, "fetch_json", lambda url: pytest.fail("appel IBU inattendu"))
    race.load_results()
    assert not set(DETAIL_COLUMNS) & set(race.results.columns)


def test_ibu_down_keeps_old_results(race, monkeypatch):
    monkeypatch.setattr(competitions_api, "fetch_json", lambda url: None)
    race.load_details()
    assert list(race.results["ibu_id"]) == ["IBU1"]
