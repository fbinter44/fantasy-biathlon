"""Tests des notifications de course (backend/services/race_notifications.py) :
courses simulées avant le départ, au départ et aux résultats officiels."""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pandas as pd

from backend.models.notifications import NotificationPrefs
from backend.services import race_notifications as rn
from backend.services.notifier import Context
from core.ibu.competitions_api import Epreuve

START = datetime(2027, 1, 8, 13, 30, tzinfo=timezone.utc)  # 14h30 à Paris
RACE = "BT2627SWRLCP05SWSP"
LENE = "BTNOR20901199301"     # présente dans athletes_info.json : « Aadlandsvik »
OTHER = "BTXXX00000000001"    # absente : nom repris des résultats
THIRD = "BTXXX00000000003"


class FakeRace(Epreuve):
    """Épreuve sans cache ni appel IBU : résultats fournis par le test."""

    def __init__(self, result_status=None, results=None, is_live=False, schedule_status=None):
        super().__init__(
            RACE, "Women 7.5 km Sprint", "SP", "SW", "ARENA am Rennsteig",
            START.isoformat(), venue=None,
            is_live=is_live, schedule_status=schedule_status, result_status=result_status,
        )
        self.results = results

    def load_results(self, force_refresh=False):
        pass


def _results():
    return pd.DataFrame({
        "rank": ["1", "2", "3", "DNF"],
        "name": ["Lene AADLANDSVIK", "Anna OTHER", "Julia THIRD", "Nora DNF"],
        "ibu_id": [LENE, OTHER, THIRD, "BTXXX00000000009"],
        "nation": ["NOR", "GER", "ITA", "SWE"],
        "points": [90, 75, 60, 0],
    })


def _ctx(now, race, pronos=None, recipients=None, clubs=()):
    ctx = Context(now=now, settings=SimpleNamespace(ibu_season_code="2627"), client=None)
    ctx.__dict__.update(
        races=[race],
        recipients=recipients if recipients is not None else {
            "sans_prono": NotificationPrefs(),
            "avec_prono": NotificationPrefs(race_start=True),
            "rien": NotificationPrefs(race_reminder=False, race_start=False, results=False),
        },
        race_pronos=pronos if pronos is not None else {"avec_prono": {RACE: OTHER}, "rien": {RACE: LENE}},
        club_members=set(clubs),
    )
    return ctx


def _notifications(detector, ctx):
    return [n for event in detector(ctx) for n in event.build(ctx)]


# ─── ⏰ Rappel ────────────────────────────────────────────────────────────────

def test_reminder_one_hour_before_only_to_players_without_prono():
    ctx = _ctx(START - timedelta(minutes=58), FakeRace())
    events = list(rn.race_reminders(ctx))
    assert [e.key for e in events] == [f"reminder:{RACE}"]
    notifs = _notifications(rn.race_reminders, ctx)
    assert [n.user_id for n in notifs] == ["sans_prono"]
    assert notifs[0].title == "⏰ Sprint F à Oberhof dans 1 h"
    assert notifs[0].body == "Tu n'as pas encore fait ton prono. Départ à 14h30."
    assert notifs[0].url == "/pronostics/course"


def test_late_reminder_says_the_real_delay():
    notifs = _notifications(rn.race_reminders, _ctx(START - timedelta(minutes=25), FakeRace()))
    assert notifs[0].title == "⏰ Sprint F à Oberhof dans 25 min"


def test_no_reminder_too_early_or_too_late():
    for delta in (timedelta(minutes=65), timedelta(minutes=5), timedelta(minutes=-1)):
        assert list(rn.race_reminders(_ctx(START - delta, FakeRace()))) == []


# ─── 🏁 Départ ────────────────────────────────────────────────────────────────

def test_start_only_to_players_with_prono_who_enabled_it():
    pronos = {"avec_prono": {RACE: LENE}, "rien": {RACE: LENE}}
    ctx = _ctx(START + timedelta(minutes=3), FakeRace(is_live=True), pronos)
    notifs = _notifications(rn.race_starts, ctx)
    assert [n.user_id for n in notifs] == ["avec_prono"]  # « rien » a un prono mais l'a désactivé
    assert notifs[0].title == "🏁 C'est parti : Sprint F à Oberhof"
    assert notifs[0].body == "Ton prono : Aadlandsvik. Résultats dès l'arrivée."
    assert notifs[0].url == "/calendrier"


def test_start_opens_club_pronos_for_club_members():
    notifs = _notifications(rn.race_starts, _ctx(START + timedelta(minutes=3), FakeRace(), clubs=["avec_prono"]))
    assert notifs[0].url == "/ligue/pronostics?vue=courses"


def test_no_start_before_departure_or_long_after():
    for now in (START - timedelta(minutes=1), START + timedelta(minutes=31)):
        assert list(rn.race_starts(_ctx(now, FakeRace()))) == []


# ─── 🏆 Résultats ─────────────────────────────────────────────────────────────

def test_no_results_notification_while_unofficial_or_running():
    now = START + timedelta(hours=1)
    assert list(rn.race_results(_ctx(now, FakeRace(result_status="UNOFFICIAL", results=_results())))) == []
    running = FakeRace(results=_results(), is_live=True, schedule_status="RUNNING")
    assert list(rn.race_results(_ctx(now, running))) == []
    assert list(rn.race_results(_ctx(now, FakeRace(result_status="OFFICIAL", results=pd.DataFrame())))) == []


def test_official_results_with_each_players_outcome():
    recipients = {uid: NotificationPrefs() for uid in ("bon", "troisieme", "dnf", "sans_prono")}
    recipients["off"] = NotificationPrefs(results=False)
    pronos = {
        "bon": {RACE: LENE},
        "troisieme": {RACE: THIRD},
        "dnf": {RACE: "BTXXX00000000009"},
        "off": {RACE: LENE},
    }
    ctx = _ctx(START + timedelta(hours=1), FakeRace(result_status="OFFICIAL", results=_results()), pronos, recipients)
    events = list(rn.race_results(ctx))
    assert [e.key for e in events] == [f"results:{RACE}"]
    by_user = {n.user_id: n for n in events[0].build(ctx)}
    assert set(by_user) == {"bon", "troisieme", "dnf", "sans_prono"}
    assert by_user["bon"].title == "🏆 Sprint F à Oberhof : victoire d'Aadlandsvik"
    assert by_user["bon"].body == "Ton prono était le bon : +10 pts 🎉"
    assert by_user["troisieme"].body == "Ton prono Julia THIRD : 3e."
    assert by_user["dnf"].body == "Ton prono Nora DNF n'est pas classée."
    assert by_user["sans_prono"].body == "Tu n'avais pas de prono sur cette course."
    assert by_user["bon"].tag == f"race-{RACE}"


def test_results_never_made_official_are_sent_after_the_tracking_window():
    """Même règle que l'app : passé le suivi (8 h), les résultats publiés sont définitifs."""
    ctx = _ctx(START + timedelta(hours=9), FakeRace(result_status="UNOFFICIAL", results=_results()))
    assert len(list(rn.race_results(ctx))) == 1


def test_no_results_notification_after_twelve_hours():
    ctx = _ctx(START + timedelta(hours=13), FakeRace(result_status="OFFICIAL", results=_results()))
    assert list(rn.race_results(ctx)) == []


def test_ordinals_and_ranks():
    assert rn._ordinal(1, women=True) == "1re" and rn._ordinal(1, women=False) == "1er"
    assert rn._ordinal(4, women=True) == "4e"
    assert rn._rank("=3") == 3 and rn._rank("DNF") is None
