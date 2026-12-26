"""
Tests unitaires des règles de fraîcheur du cache (utils/cache_helpers.py).

should_refresh_after_race() a été modifiée en cours de projet (passage d'un
"un seul essai à +5h puis figé pour toujours" à une fenêtre de retry de 24h)
pour absorber une publication tardive des résultats IBU — zéro test ne
couvrait cette logique avant, alors que c'est elle qui a permis de repérer et
corriger un vrai bug de cache cette saison (voir test_classement_cache.py).

Toutes les dates sont exprimées en delta autour de "maintenant" (pas de mock
d'horloge) — plus lisible et robuste dans le temps.
"""

from datetime import datetime, timedelta, timezone

from utils.cache_helpers import should_refresh_after_race, should_refresh_calendar, should_refresh_race_results

NOW = datetime.now(timezone.utc)


def ago(**kw) -> datetime:
    return NOW - timedelta(**kw)


def hence(**kw) -> datetime:
    return NOW + timedelta(**kw)


# ─── should_refresh_after_race ────────────────────────────────────────────────

class TestShouldRefreshAfterRace:

    def test_no_reference_time_never_refreshes(self):
        """Pas de course terminée (saison pas commencée) → jamais de refresh,
        c'est le vrai bug de cette saison si mal géré en amont (voir
        classement_cache.py, corrigé par le fingerprint sensible au contenu
        plutôt que de compter sur ce signal pour le pré-saison)."""
        assert should_refresh_after_race(None, ago(hours=100)) is False
        assert should_refresh_after_race(None, None) is False

    def test_within_grace_period_no_refresh(self):
        """Moins de 5h après la course → l'IBU n'a pas encore forcément publié."""
        reference = ago(hours=2)
        assert should_refresh_after_race(reference, None) is False

    def test_no_cache_yet_after_grace_period_refreshes(self):
        reference = ago(hours=6)
        assert should_refresh_after_race(reference, None) is True

    def test_stale_cache_older_than_reference_refreshes(self):
        reference = ago(hours=6)
        cache_timestamp = ago(hours=10)  # caché avant même la course
        assert should_refresh_after_race(reference, cache_timestamp) is True

    def test_fresh_cache_just_refreshed_no_refresh(self):
        reference = ago(hours=6)
        cache_timestamp = ago(minutes=1)  # vient d'être rafraîchi
        assert should_refresh_after_race(reference, cache_timestamp) is False

    def test_retry_window_retries_every_30min(self):
        """Dans la fenêtre de 24h après la course, on retente toutes les 30min
        si le cache commence à dater — absorbe une publication tardive."""
        reference = ago(hours=8)
        cache_timestamp = ago(hours=6, minutes=31)  # rafraîchi juste après la grâce, plus de 30min
        assert should_refresh_after_race(reference, cache_timestamp) is True

    def test_retry_window_too_soon_since_last_check_no_refresh(self):
        reference = ago(hours=8)
        cache_timestamp = ago(minutes=10)  # rafraîchi il y a moins de 30min
        assert should_refresh_after_race(reference, cache_timestamp) is False

    def test_after_retry_window_locked_forever(self):
        """Passé 24h après la course, on considère les résultats définitifs —
        plus de refresh même si le cache est ancien."""
        reference = ago(hours=30)
        cache_timestamp = ago(hours=29)  # vieux, mais fenêtre de retry dépassée
        assert should_refresh_after_race(reference, cache_timestamp) is False


# ─── should_refresh_calendar ───────────────────────────────────────────────────

class TestShouldRefreshCalendar:

    def test_past_venue_never_refreshes(self):
        """Venue déjà passée → calendrier figé, même sans cache du tout."""
        assert should_refresh_calendar(ago(days=1), None) is False
        assert should_refresh_calendar(ago(days=1), ago(days=10)) is False

    def test_upcoming_venue_no_cache_refreshes(self):
        assert should_refresh_calendar(hence(days=5), None) is True

    def test_upcoming_venue_fresh_cache_no_refresh(self):
        assert should_refresh_calendar(hence(days=5), ago(hours=1)) is False

    def test_upcoming_venue_stale_cache_refreshes(self):
        """Cache vieux de plus de 24h sur une venue à venir → on retente
        (l'IBU a pu ajuster l'horaire depuis)."""
        assert should_refresh_calendar(hence(days=5), ago(hours=25)) is True

    def test_no_venue_start_known_yet_treated_as_upcoming(self):
        """venue_start=None (calendrier jamais chargé) → traité comme à
        venir, pas comme passé — sinon on ne chargerait jamais rien."""
        assert should_refresh_calendar(None, None) is True

    def test_live_races_refresh_every_15min_even_if_venue_started(self):
        """Course partie pas encore OFFICIAL → le calendrier (qui porte les
        statuts IBU) se rafraîchit toutes les 15 min, venue commencée ou non."""
        assert should_refresh_calendar(ago(days=1), ago(minutes=16), live_races=True) is True
        assert should_refresh_calendar(ago(days=1), ago(minutes=5), live_races=True) is False

    def test_race_soon_refreshes_hourly_even_between_races_of_a_weekend(self):
        """Course dans les 24 h → horaires revérifiés toutes les heures, même
        si la venue a déjà commencé (course du lendemain dans le même week-end)."""
        assert should_refresh_calendar(ago(days=1), ago(minutes=61), race_soon=True) is True
        assert should_refresh_calendar(ago(days=1), ago(minutes=30), race_soon=True) is False
        assert should_refresh_calendar(hence(hours=10), ago(minutes=61), race_soon=True) is True

    def test_started_venue_without_race_soon_stays_frozen(self):
        assert should_refresh_calendar(ago(days=1), ago(hours=5), race_soon=False) is False


# ─── should_refresh_race_results ──────────────────────────────────────────────

class TestShouldRefreshRaceResults:

    def test_future_race_never_fetched(self):
        assert should_refresh_race_results(hence(hours=1), False, None, None, None) is False

    def test_live_race_not_fetched(self):
        """En cours → pas encore de classement à récupérer."""
        assert should_refresh_race_results(ago(minutes=30), True, None, None, None) is False

    def test_finished_without_results_retried_every_5min(self):
        """Course finie mais l'IBU sert encore la liste de départ → on
        retente plus souvent tant qu'aucun résultat n'est publié."""
        assert should_refresh_race_results(ago(hours=1), False, "UNOFFICIAL", ago(minutes=6), None, cache_empty=True) is True
        assert should_refresh_race_results(ago(hours=1), False, "UNOFFICIAL", ago(minutes=6), None, cache_empty=False) is False

    def test_finished_race_no_cache_fetched_immediately(self):
        """Plus de délai de 5h : dès la fin du direct, on récupère."""
        assert should_refresh_race_results(ago(minutes=50), False, None, None, None) is True

    def test_cache_older_than_start_refetched(self):
        assert should_refresh_race_results(ago(hours=1), False, None, ago(hours=2), None) is True

    def test_provisional_results_retried_every_15min(self):
        assert should_refresh_race_results(ago(hours=2), False, None, ago(minutes=16), None) is True
        assert should_refresh_race_results(ago(hours=2), False, None, ago(minutes=5), None) is False

    def test_becoming_official_refetches_immediately(self):
        assert should_refresh_race_results(ago(hours=2), False, "OFFICIAL", ago(minutes=1), None) is True

    def test_cached_while_official_is_frozen(self):
        assert should_refresh_race_results(ago(hours=2), False, "OFFICIAL", ago(hours=1), "OFFICIAL") is False

    def test_never_official_stops_after_8h(self):
        assert should_refresh_race_results(ago(hours=9), False, None, ago(hours=1), None) is False
        assert should_refresh_race_results(ago(hours=7), False, None, ago(hours=1), None) is True
