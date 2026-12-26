"""Tests du récap du week-end et du rappel de clôture des pronos saison
(backend/services/recap_notifications.py)."""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pandas as pd
import pytest

from backend.models.notifications import NotificationPrefs
from backend.models.standings import PlayerPoints, VenueEvolution
from backend.services import recap_notifications as rc
from backend.services.notifier import Context
from core.ibu.competitions_api import Epreuve

SATURDAY = datetime(2027, 1, 9, 13, 30, tzinfo=timezone.utc)
SUNDAY = SATURDAY + timedelta(days=1)


class FakeRace(Epreuve):
    def __init__(self, race_id, start, result_status="OFFICIAL"):
        super().__init__(
            race_id, "", "SP", "SW", "ARENA am Rennsteig", start.isoformat(), venue=None,
            result_status=result_status,
        )
        self.results = pd.DataFrame({"rank": ["1"], "name": ["X"], "ibu_id": ["A"], "nation": ["NOR"], "points": [90]})

    def load_results(self, force_refresh=False):
        pass


def _venue(*races):
    return SimpleNamespace(epreuves=list(races))


def _players(*rows):
    """rows : (user_id, total_points), déjà dans l'ordre du classement global."""
    return [
        PlayerPoints(user_id=uid, username=uid, total_points=pts, men_points=0, women_points=0,
                     globe_points=0, race_points=0, rank=i)
        for i, (uid, pts) in enumerate(rows, start=1)
    ]


def _ctx(now, venues=(), recipients=None, clubs=()):
    ctx = Context(now=now, settings=SimpleNamespace(ibu_season_code="2627"), client=None)
    ctx.__dict__.update(
        venues=list(venues),
        recipients=recipients or {},
        clubs=list(clubs),
    )
    return ctx


# ─── 📊 Récap ─────────────────────────────────────────────────────────────────

def _weekend(last_status="OFFICIAL"):
    # 1er week-end sans course, le 2e est celui qui se termine
    return [_venue(), _venue(FakeRace("R1", SATURDAY), FakeRace("R2", SUNDAY, last_status))]


def test_recap_waits_for_every_race_to_be_official():
    now = SUNDAY + timedelta(hours=2)
    assert list(rc.weekend_recaps(_ctx(now, _weekend("UNOFFICIAL")))) == []
    events = list(rc.weekend_recaps(_ctx(now, _weekend())))
    assert [e.key for e in events] == ["recap:2627-02"]


def test_no_recap_before_the_last_race_or_a_day_after():
    assert list(rc.weekend_recaps(_ctx(SUNDAY - timedelta(hours=1), _weekend()))) == []
    assert list(rc.weekend_recaps(_ctx(SUNDAY + timedelta(hours=25), _weekend()))) == []


def test_recap_gives_points_and_place_in_each_club(monkeypatch):
    evolution = [
        VenueEvolution(index=1, name="A", start_date="", end_date="",
                       players=_players(("bob", 100), ("alice", 90), ("carl", 50))),
        VenueEvolution(index=2, name="Oberhof", start_date="", end_date="",
                       players=_players(("alice", 130), ("bob", 110), ("carl", 50))),
    ]
    monkeypatch.setattr(rc, "evolution_ranking", lambda settings, season: evolution)
    recipients = {uid: NotificationPrefs() for uid in ("alice", "carl", "sans_club", "sans_pronos")}
    recipients["bob"] = NotificationPrefs(weekend_recap=False)
    clubs = [("Les Potes", {"alice", "bob", "carl", "sans_pronos"}), ("Famille", {"alice"})]
    ctx = _ctx(SUNDAY + timedelta(hours=2), _weekend(), recipients, clubs)
    [event] = rc.weekend_recaps(ctx)
    by_user = {n.user_id: n for n in event.build(ctx)}

    assert set(by_user) == {"alice", "carl"}
    assert by_user["alice"].title == "📊 Bilan du week-end à Oberhof"
    assert by_user["alice"].body == "+40 pts ce week-end. Les Potes : 1er sur 3 (+1 place) · Famille : 1er sur 1 (stable)"
    assert by_user["carl"].body == "Pas de point gagné ce week-end. Les Potes : 3e sur 3 (stable)"
    assert by_user["alice"].url == "/mes-resultats"


def test_recap_body_limits_the_number_of_clubs():
    body = rc.recap_body(-5, [f"Club {i} : 1er sur 2" for i in range(5)])
    assert body.startswith("-5 pts ce week-end.")
    assert body.count("Club") == 3 and body.endswith(" …")


def test_first_weekend_has_no_place_change():
    assert rc._move(None, 2) == ""
    assert rc._move(5, 2) == " (+3 places)" and rc._move(1, 2) == " (-1 place)"


# ─── 📅 Clôture des pronos saison ─────────────────────────────────────────────

DEADLINE = datetime(2027, 11, 24, 23, 59, tzinfo=rc.PARIS_WINTER)  # un mercredi


@pytest.fixture
def deadline(monkeypatch):
    monkeypatch.setattr(rc, "PRONOS_DEADLINE_BY_SEASON", {"2728": DEADLINE})


def _paris(day, hour):
    return datetime(2027, 11, day, hour, 0, tzinfo=rc.PARIS_WINTER)


def test_deadline_reminders_at_noon_three_days_before_and_on_the_last_day(deadline):
    assert [e.key for e in rc.season_deadlines(_ctx(_paris(21, 12)))] == ["deadline3:2728"]
    assert [e.key for e in rc.season_deadlines(_ctx(_paris(24, 14)))] == ["deadline0:2728"]
    for when in (_paris(21, 11), _paris(21, 18), _paris(23, 12), _paris(24, 19), _paris(25, 12)):
        assert list(rc.season_deadlines(_ctx(when))) == []


def test_deadline_texts():
    assert rc.deadline_text(DEADLINE, 3) == (
        "📅 Plus que 3 jours pour tes pronos saison",
        "Clôture mercredi 24 novembre à 23h59 : complète ton Top 5 et tes globes.",
    )
    assert rc.deadline_text(DEADLINE, 0)[1] == "Clôture ce soir à 23h59 : complète ton Top 5 et tes globes."


def _record(uid, missing_globe=False):
    globes = {f"globe_{d}_{g}": "X" for d in ("sprint", "pursuit", "individual", "mass_start") for g in "hf"}
    if missing_globe:
        globes["globe_sprint_h"] = ""
    return {"user_id": uid, "season": "2728", "top5_h": "A,B,C,D,E", "top5_f": "F,G,H,I,J", **globes}


def test_deadline_only_to_players_with_incomplete_pronos(deadline, monkeypatch):
    monkeypatch.setattr(rc, "get_all_pronostics", lambda settings, season: [
        _record("complet"), _record("incomplet", missing_globe=True),
    ])
    recipients = {uid: NotificationPrefs() for uid in ("complet", "incomplet", "aucun")}
    recipients["off"] = NotificationPrefs(season_deadline=False)
    ctx = _ctx(_paris(21, 12), recipients=recipients)
    [event] = rc.season_deadlines(ctx)
    notifs = list(event.build(ctx))
    assert sorted(n.user_id for n in notifs) == ["aucun", "incomplet"]
    assert notifs[0].url == "/pronostics/saison"


def test_pronos_complete():
    assert rc.pronos_complete(_record("x"))
    assert not rc.pronos_complete(_record("x", missing_globe=True))
    assert not rc.pronos_complete({**_record("x"), "top5_f": "F,G,H"})
    assert not rc.pronos_complete(None)
