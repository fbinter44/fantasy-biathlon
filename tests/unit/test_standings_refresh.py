"""Règle de rafraîchissement des classements IBU en cache."""

from datetime import datetime, timedelta, timezone

import pytest

from core.ibu.current_standings_api import IBUCurrentStandingsAPI
from utils.cache_helpers import LIVE_REFRESH_MINUTES, STANDINGS_WINDOW_HOURS


class FakeClient:
    def __init__(self, last_race_end, expected=7):
        self._last_race_end = last_race_end
        self._expected = expected

    def get_last_race_end(self):
        return self._last_race_end

    def expected_race_count(self, gender, discipline):
        return self._expected


def _should_refresh(race_ago: timedelta, cache_ago: timedelta, race_count: int) -> bool:
    now = datetime.now(timezone.utc)
    api = IBUCurrentStandingsAPI("2627", client=FakeClient(now - race_ago))
    cached = {"timestamp": now - cache_ago, "race_count": race_count}
    return api.should_refresh_cache("Women", "General", cached)


AFTER_WINDOW = timedelta(hours=STANDINGS_WINDOW_HOURS + 48)


def test_up_to_date_cache_is_kept():
    assert not _should_refresh(AFTER_WINDOW, timedelta(days=9), race_count=7)


def test_stale_cache_never_retried_after_window_is_refreshed():
    """Personne n'a ouvert l'app pendant la fenêtre : on rattrape quand même."""
    assert _should_refresh(AFTER_WINDOW, timedelta(days=9), race_count=5)


def test_no_endless_retry_after_window():
    """Course annulée : déjà retenté après la fenêtre → on n'insiste pas."""
    assert not _should_refresh(AFTER_WINDOW, timedelta(hours=1), race_count=5)


@pytest.mark.parametrize("cache_age_minutes, expected", [
    (LIVE_REFRESH_MINUTES + 1, True),
    (LIVE_REFRESH_MINUTES - 1, False),
])
def test_periodic_retry_inside_window(cache_age_minutes, expected):
    assert _should_refresh(timedelta(hours=2), timedelta(minutes=cache_age_minutes), race_count=5) is expected
