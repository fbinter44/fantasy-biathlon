import pandas as pd
import os
import pickle
from datetime import datetime, timedelta, timezone
import json

from utils.api_helpers import DISCIPLINE_CODES
from utils.ibu_http import fetch_json
from utils.cache_helpers import (
    CACHE_STANDINGS_DIR, LIVE_REFRESH_MINUTES, STANDINGS_WINDOW_HOURS,
    should_refresh_after_race, save_pickle_atomic,
)


class IBUCurrentStandingsAPI:
    """
    Accès aux classements globaux IBU (CupResults).
    """

    BASE_URL = "https://bw.biathlonresults.com/modules/sportapi/api/CupResults"

    def __init__(self, season_code, client=None):
        self.season_code = season_code
        self.start = season_code[:2]
        self.end = season_code[2:]
        self.client = client

    def _build_url(self, gender, discipline):
        code = DISCIPLINE_CODES[gender][discipline]
        cup_id = f"BT{self.start}{self.end}SWRLCP__{code}"
        return f"{self.BASE_URL}?CupId={cup_id}&Language=EN"

    def cache_path(self, gender, discipline):
        os.makedirs(CACHE_STANDINGS_DIR, exist_ok=True)
        code = DISCIPLINE_CODES[gender][discipline]
        return os.path.join(CACHE_STANDINGS_DIR, f"BT{self.season_code}SWRLCP{code}.pkl")
    
    def should_refresh_standings(self, last_race_end, cache_timestamp):
        return should_refresh_after_race(last_race_end, cache_timestamp)

    def read_cache(self, gender, discipline) -> dict | None:
        cache_path = self.cache_path(gender, discipline)
        if not os.path.exists(cache_path):
            return None
        with open(cache_path, "rb") as f:
            return pickle.load(f)

    def is_outdated(self, gender, discipline, cached: dict | None) -> bool:
        """
        Le classement en cache intègre-t-il toutes les courses dont les
        résultats sont publiés ? On compare son RaceCount IBU au nombre de
        courses de ce genre/discipline avec résultats. Ancien cache sans
        RaceCount → ancienne règle (5h après la dernière course).
        """
        if cached is None:
            return True
        last_race_end = self.client.get_last_race_end()
        race_count = cached.get("race_count")
        if race_count is None:
            return self.should_refresh_standings(last_race_end, cached.get("timestamp"))
        return race_count < self.client.expected_race_count(gender, discipline)

    def should_refresh_cache(self, gender, discipline, cached: dict | None) -> bool:
        """Classement en retard sur les résultats → nouvel appel toutes les
        LIVE_REFRESH_MINUTES, pendant STANDINGS_WINDOW_HOURS après la dernière
        course. Au-delà, une seule tentative : sans elle, un cache que
        personne n'a consulté pendant la fenêtre resterait figé jusqu'à la
        course suivante."""
        if cached is None:
            return True
        if not self.is_outdated(gender, discipline, cached):
            return False
        if cached.get("race_count") is None:
            return True  # ancienne règle déjà évaluée dans is_outdated
        now = datetime.now(timezone.utc)
        last_race_end = self.client.get_last_race_end()
        if last_race_end is None:
            return False
        ts = cached.get("timestamp")
        window_end = last_race_end + timedelta(hours=STANDINGS_WINDOW_HOURS)
        if now >= window_end:
            return ts is None or ts < window_end
        return ts is None or now >= ts + timedelta(minutes=LIVE_REFRESH_MINUTES)

    def get_results(self, gender, discipline, top=None, force_refresh=False):
        """Classement IBU (top `top`, ou complet si None). Le cache garde
        toujours le classement complet : un athlète hors top 20 a lui aussi
        une place et des points (prono globe, voir backend/routers/score.py)."""
        def head(df):
            return df if top is None else df.head(top)

        cache_path = self.cache_path(gender, discipline)

        cached = self.read_cache(gender, discipline)
        cached_df = cached["standings"] if cached else None
        cache_timestamp = cached.get("timestamp") if cached else None
        # Cache écrit avant qu'on garde le classement complet (top 20 seulement)
        partial = cached is not None and not cached.get("full")

        # Récupérer la dernière course terminée via IBUClient
        last_race_end = self.client.get_last_race_end()

        # Décider si on doit rafraîchir
        if (
            not force_refresh
            and cached_df is not None
            and not partial
            and not self.should_refresh_cache(gender, discipline, cached)
        ):
            return head(cached_df)

        # Sinon → API
        url = self._build_url(gender, discipline)
        data = fetch_json(url)
        if not isinstance(data, dict):
            # IBU indisponible → classement en cache (même en retard), ou vide
            # au tout premier chargement ; nouvelle tentative plus tard.
            if cached_df is not None:
                return head(cached_df)
            return pd.DataFrame(columns=["id", "rank", "name", "nation", "points"])
        rows = data.get("Rows") or []

        df = pd.DataFrame({
            "id": [r["IBUId"] for r in rows],
            "rank": [r["Rank"] for r in rows],
            "name": [r["Name"] for r in rows],
            "nation": [r["Nat"] for r in rows],
            "points": [r["Score"] for r in rows],
        })

        save_pickle_atomic(cache_path, {
            "standings": df,
            "timestamp": datetime.now(timezone.utc),
            # Nombre de courses intégrées par l'IBU (0 si pas encore de course)
            "race_count": (data.get("RaceCount") or 0) if rows else 0,
            "full": True,
        })

        # Mise à jour du fichier de json qui stocke les dates de mise à jour des classements
        if self.should_refresh_standings(last_race_end, cache_timestamp):
            state_file = "users_info/standings_state.json"
            os.makedirs("users_info", exist_ok=True)
            if not os.path.exists(state_file):
                with open(state_file, "w") as f:
                    json.dump({"results_version": 1, "users_seen": {}}, f)  # fichier JSON vide
            state = json.load(open(state_file))
            state["results_version"] += 1
            json.dump(state, open(state_file, "w"))

        return head(df)
