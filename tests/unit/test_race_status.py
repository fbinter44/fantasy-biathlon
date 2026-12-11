"""
Tests unitaires du statut d'une course (core/ibu/competitions_api.Epreuve.status).

Valeurs IBU réelles observées pendant le sprint F du Grand-Bornand
(2026-12-10), endpoint Competitions :
  - avant le départ : IsLive=true,  ScheduleStatus=GETTING_READY, ResultStatus=START_LIST
  - pendant :         IsLive=true,  ScheduleStatus=RUNNING,       ResultStatus=LIVE
  - après l'arrivée : IsLive=true (!), ScheduleStatus=FINISHED,   ResultStatus=UNOFFICIAL
  - homologuée :      IsLive=false, ScheduleStatus=FINISHED,      ResultStatus=OFFICIAL
                      (StatusText=Final ; Results : IsResult=true, rangs et points WC)
  - veille de course : ScheduleStatus=SCHEDULED, ResultStatus=START_LIST
"""

from datetime import datetime, timedelta, timezone

import pandas as pd

from core.ibu.competitions_api import Epreuve, RESULT_COLUMNS

NOW = datetime.now(timezone.utc)


def make_race(start, is_live, schedule_status, result_status, with_results):
    ep = Epreuve(
        "RACE", "Sprint", "SP", "SW", "Le Grand Bornand",
        start.isoformat(), None,
        is_live=is_live, schedule_status=schedule_status, result_status=result_status,
    )
    ep.results = (
        pd.DataFrame([["1", "A", "IBU1", "FRA", 90]], columns=RESULT_COLUMNS)
        if with_results else pd.DataFrame(columns=RESULT_COLUMNS)
    )
    return ep


class TestRaceStatus:

    def test_before_start_is_upcoming_even_if_ibu_says_live(self):
        """IsLive passe à true dès la mise en place, avant le départ."""
        ep = make_race(NOW + timedelta(minutes=15), True, "GETTING_READY", "START_LIST", False)
        assert ep.status() == "a_venir"

    def test_running(self):
        ep = make_race(NOW - timedelta(minutes=20), True, "RUNNING", "LIVE", False)
        assert ep.is_running
        assert ep.status() == "en_cours"

    def test_finished_but_still_islive_is_not_running(self):
        """Le cas qui a motivé is_running : IsLive reste à true après l'arrivée."""
        ep = make_race(NOW - timedelta(hours=1), True, "FINISHED", "UNOFFICIAL", True)
        assert not ep.is_running
        assert ep.status() == "provisoire"

    def test_finished_without_results_yet_stays_in_progress(self):
        """Garde-fou : course finie mais Results sert encore la liste de départ."""
        ep = make_race(NOW - timedelta(hours=1), True, "FINISHED", "UNOFFICIAL", False)
        assert ep.status() == "en_cours"

    def test_official(self):
        ep = make_race(NOW - timedelta(hours=2), False, "FINISHED", "OFFICIAL", True)
        assert ep.status() == "terminee"

    def test_old_cache_without_status_is_finished(self):
        """Cache calendrier antérieur à l'ajout des statuts (champs absents)."""
        ep = make_race(NOW - timedelta(days=3), False, None, None, True)
        assert ep.status() == "terminee"
