import pandas as pd
import pickle
import os
from datetime import datetime, timedelta, timezone
import json

from utils.cache_helpers import (
    CACHE_VENUES_DIR, CACHE_RESULTS_DIR, RESULTS_WINDOW_HOURS, RACE_SOON_HOURS,
    should_refresh_calendar, should_refresh_race_results, save_pickle_atomic,
)
from utils.ibu_http import fetch_json
from utils.biathlon_data import RELAY_IDS, NB_VENUES_BY_SEASON, DISCIPLINE_MAP, GENDERS_CODES, DISCIPLINES_WINNERS


# ---------------------------------------------------------
# EPREUVE (une course)
# ---------------------------------------------------------

RESULT_COLUMNS = ["rank", "name", "ibu_id", "nation", "points"]
# Temps et tir — absents des caches écrits avant leur ajout (voir load_details)
DETAIL_COLUMNS = ["total_time", "behind", "shootings", "shooting_total"]


class Epreuve:
    def __init__(
        self, race_id, short_desc, discipline, category, location, start_time, venue,
        is_live=False, schedule_status=None, result_status=None,
    ):
        self.race_id = race_id
        self.short_desc = short_desc
        self.discipline = discipline
        self.category = category
        self.location = location
        self.start_time = datetime.fromisoformat(start_time.replace("Z", "+00:00"))
        self.date = self.start_time.date()
        self.venue = venue
        # Statuts IBU (endpoint Competitions) — absents des caches calendrier
        # écrits avant leur ajout : valeurs par défaut gérées dans status().
        self.is_live = bool(is_live)
        self.schedule_status = schedule_status
        self.result_status = result_status
        self.results = None
        self.cache_timestamp = None
        self.cached_result_status = None

    @property
    def cache_path(self):
        os.makedirs(CACHE_RESULTS_DIR, exist_ok=True)
        return os.path.join(CACHE_RESULTS_DIR, f"{self.race_id}.pkl")

    def is_active(self, now=None) -> bool:
        """Course partie depuis moins de RESULTS_WINDOW_HOURS et pas encore
        OFFICIAL : ses statuts et résultats peuvent encore bouger."""
        now = now or datetime.now(timezone.utc)
        return (
            self.start_time <= now < self.start_time + timedelta(hours=RESULTS_WINDOW_HOURS)
            and self.result_status != "OFFICIAL"
        )

    @property
    def is_running(self) -> bool:
        """Course réellement en cours. IsLive seul ne suffit pas : observé le
        2026-12-10, l'IBU le met à true dès la mise en place (GETTING_READY,
        avant le départ) et le LAISSE à true après l'arrivée (FINISHED /
        UNOFFICIAL) — seul ScheduleStatus dit si la course est finie."""
        return self.is_live and self.schedule_status != "FINISHED"

    def has_results(self) -> bool:
        return self.results is not None and not self.results.empty

    def status(self, now=None) -> str:
        """
        Statut affiché d'une course (résultats chargés au préalable via
        load_results() pour les courses parties) :
          - "a_venir"    : heure de départ pas atteinte ;
          - "en_cours"   : IsLive et ScheduleStatus != FINISHED — ou course
                           partie sans aucun résultat publié (garde-fou :
                           retard au départ, statut IBU pas encore à jour) ;
          - "provisoire" : plus en direct, résultats publiés mais pas OFFICIAL ;
          - "terminee"   : ResultStatus OFFICIAL.
        """
        now = now or datetime.now(timezone.utc)
        if now < self.start_time:
            return "a_venir"
        if self.is_running:
            return "en_cours"
        if not self.has_results():
            return "en_cours"
        if self.result_status == "OFFICIAL":
            return "terminee"
        # Statut jamais devenu OFFICIAL dans notre cache (ancien cache sans
        # statut, ou homologation après la fin du suivi) → considéré définitif.
        if now >= self.start_time + timedelta(hours=RESULTS_WINDOW_HOURS):
            return "terminee"
        return "provisoire"

    def should_refresh(self):
        cache_empty = True
        if os.path.exists(self.cache_path):
            with open(self.cache_path, "rb") as f:
                data = pickle.load(f)
                self.cache_timestamp = data.get("timestamp")
                self.cached_result_status = data.get("result_status")
                cached = data.get("results")
                cache_empty = cached is None or cached.empty

        return should_refresh_race_results(
            self.start_time, self.is_running, self.result_status,
            self.cache_timestamp, self.cached_result_status,
            cache_empty=cache_empty,
        )

    def _load_cache_or_empty(self):
        if os.path.exists(self.cache_path):
            with open(self.cache_path, "rb") as f:
                data = pickle.load(f)
            self.results = data["results"]
            self.cache_timestamp = data.get("timestamp")
            self.cached_result_status = data.get("result_status")
        else:
            self.results = pd.DataFrame(columns=RESULT_COLUMNS)

    def load_results(self, force_refresh=False):
        # 1) Retrieve from cache if possible
        if not force_refresh and not self.should_refresh() and os.path.exists(self.cache_path):
            with open(self.cache_path, "rb") as f:
                data = pickle.load(f)
                self.results = data["results"]
                self.cache_timestamp = data.get("timestamp")
                self.cached_result_status = data.get("result_status")
                return
        # Course pas encore partie (ou en direct) et rien en cache → pas d'appel
        if not force_refresh and not os.path.exists(self.cache_path):
            now = datetime.now(timezone.utc)
            if now < self.start_time or self.is_running:
                self.results = pd.DataFrame(columns=RESULT_COLUMNS)
                return
        # 2) Otherwise request to the API and save to cache
        url = f"https://bw.biathlonresults.com/modules/sportapi/api/Results?RaceId={self.race_id}&Language=en"
        data = fetch_json(url)
        if not isinstance(data, dict):
            # IBU indisponible → on garde le cache existant (ou rien) sans
            # l'écraser : nouvelle tentative à une prochaine requête.
            self._load_cache_or_empty()
            return
        # Hors classement (liste de départ, course pas encore courue) → vide
        rows = (data.get("Results") or []) if data.get("IsResult") else []
        df = pd.DataFrame(
            {
                "rank": [r["Rank"] for r in rows],
                "name": [r["Name"] for r in rows],
                "ibu_id": [r["IBUId"] for r in rows],
                "nation": [r["Nat"] for r in rows],
                "points": [r["WC"] for r in rows],
                "total_time": [r.get("TotalTime") for r in rows],
                "behind": [r.get("Behind") for r in rows],
                "shootings": [r.get("Shootings") for r in rows],
                "shooting_total": [r.get("ShootingTotal") for r in rows],
            },
            columns=RESULT_COLUMNS + DETAIL_COLUMNS,
        )
        self.results = df
        self.cache_timestamp = datetime.now(timezone.utc)
        # Statut au moment de l'appel : un cache récupéré OFFICIAL est figé
        self.cached_result_status = self.result_status

        save_pickle_atomic(self.cache_path, {
            "results": df,
            "timestamp": self.cache_timestamp,
            "result_status": self.result_status,
        })

        # Mise à jour du fichier de json qui stocke les dates de mise à jour des classements
        if self.should_refresh():
            state_file = "users_info/results_state.json"
            os.makedirs("users_info", exist_ok=True)
            if not os.path.exists(state_file):
                with open(state_file, "w") as f:
                    json.dump({"results_version": 1, "users_seen": {}}, f)  # fichier JSON vide
            state = json.load(open(state_file))
            state["results_version"] += 1
            json.dump(state, open(state_file, "w"))


    def load_details(self):
        """Résultats avec temps et tir. Un cache écrit avant l'ajout de ces
        colonnes est rechargé une fois, course par course à l'ouverture (et non
        dans load_results, qui relancerait un appel IBU par course de la saison)."""
        self.load_results()
        if self.has_results() and any(c not in self.results.columns for c in DETAIL_COLUMNS):
            self.load_results(force_refresh=True)

    def top40(self):
            """Retourne le top 40."""
            return self.results.head(40)


# ---------------------------------------------------------
# VENUE (un week-end de compétitions)
# ---------------------------------------------------------

class CompetitionVenue:
    BASE_URL = "https://bw.biathlonresults.com/modules/sportapi/api/Competitions"

    def __init__(self, season_code, event_id):
        self.season_code = season_code
        self.event_id = event_id
        self.epreuves = []
        self.start_date = None
        self.end_date = None

    @property
    def cache_path(self):
        os.makedirs(CACHE_VENUES_DIR, exist_ok=True)
        return os.path.join(CACHE_VENUES_DIR, f"BT{self.season_code}SWRLCP{self.event_id}.pkl")
    
    def load_epreuves(self, force_refresh=False):
        # 1) Lire le cache s'il existe, pour connaître sa date et sa fraîcheur
        cached_epreuves = []
        cache_timestamp = None
        if os.path.exists(self.cache_path):
            with open(self.cache_path, "rb") as f:
                data = pickle.load(f)
            cache_timestamp = data.get("timestamp")
            for c in data["epreuves"]:
                cached_epreuves.append(
                    Epreuve(
                        c["race_id"], c["short_desc"], c["discipline"],
                        c["category"], c["location"], c["start_time"], self,
                        is_live=c.get("is_live", False),
                        schedule_status=c.get("schedule_status"),
                        result_status=c.get("result_status"),
                    )
                )

        venue_start = min((e.start_time for e in cached_epreuves), default=None)
        live_races = any(e.is_active() for e in cached_epreuves)
        now = datetime.now(timezone.utc)
        race_soon = any(now < e.start_time <= now + timedelta(hours=RACE_SOON_HOURS) for e in cached_epreuves)

        # 2) Cache utilisable : venue passée (figée), ou pas encore due à un refresh
        if (
            not force_refresh
            and cached_epreuves
            and not should_refresh_calendar(venue_start, cache_timestamp, live_races=live_races, race_soon=race_soon)
        ):
            self.epreuves = cached_epreuves
        # 3) Sinon → requête à l'API et mise à jour du cache
        else:
            url = f"{self.BASE_URL}?EventId=BT{self.season_code}SWRLCP{self.event_id}&Language=EN"
            data = fetch_json(url)
            if not isinstance(data, list):
                # IBU indisponible → calendrier en cache (même périmé) plutôt
                # que rien ; nouvelle tentative à une prochaine requête.
                self.epreuves = cached_epreuves
                self._set_dates()
                return

            raw = []
            self.epreuves = []
            for c in data:
                if c["DisciplineId"] in RELAY_IDS:
                    continue

                ep = Epreuve(
                    c["RaceId"], c["ShortDescription"], c["DisciplineId"],
                    c["catId"], c["Location"], c["StartTime"], self,
                    is_live=c.get("IsLive", False),
                    schedule_status=c.get("ScheduleStatus"),
                    result_status=c.get("ResultStatus"),
                )
                self.epreuves.append(ep)

                raw.append(
                    {
                        "race_id": c["RaceId"],
                        "short_desc": c["ShortDescription"],
                        "discipline": c["DisciplineId"],
                        "category": c["catId"],
                        "location": c["Location"],
                        "start_time": c["StartTime"],
                        "is_live": c.get("IsLive", False),
                        "schedule_status": c.get("ScheduleStatus"),
                        "result_status": c.get("ResultStatus"),
                    }
                )

            save_pickle_atomic(self.cache_path, {"epreuves": raw, "timestamp": datetime.now(timezone.utc)})

        self._set_dates()

    def _set_dates(self):
        # Venue sans course connue (IBU indisponible au 1er chargement) :
        # pas de dates — les routes ignorent déjà les venues sans épreuve.
        dates = [e.date for e in self.epreuves]
        self.start_date = min(dates, default=None)
        self.end_date = max(dates, default=None)

    def load_all_results(self):
        for e in self.epreuves:
            e.load_results()

    def __repr__(self):
        return f"<CompetitionWeekEnd {self.event_id} ({self.start_date} → {self.end_date})>"


# ---------------------------------------------------------
# API COMPETITIONS (point d'entrée)
# ---------------------------------------------------------

class IBUCompetitionsAPI:
    """
    API pour charger toutes les venues d'une saison.
    """

    def __init__(self, season_code):
        self.season_code = season_code

        # Nombre de venues par saison
        self.nb_venues = NB_VENUES_BY_SEASON[season_code]

        self.venues = []
        self.results_loaded = False
        self.progress_by_discipline = {
            "Men": {
                disc: {"total_races": 0, "finished_races": 0}
                for disc in DISCIPLINES_WINNERS.keys()
                }, 
            "Women": {
                disc: {"total_races": 0, "finished_races": 0}
                for disc in DISCIPLINES_WINNERS.keys()
                }, 
            }

    def load_venues(self, force=False):
        for i in range(1, self.nb_venues + 1):
            event_id = f"{i:02d}"
            venue = CompetitionVenue(self.season_code, event_id)
            venue.load_epreuves(force_refresh=force)
            self.venues.append(venue)

    def load_venues_results(self):
        if not self.venues:
            self.load_venues()
        for v in self.venues:
            v.load_all_results()
        self.results_loaded = True

    def compute_progress_by_discipline(self):
        if not self.results_loaded:
            self.load_venues_results()
        for venue in self.venues:
            for ep in venue.epreuves:
                gender = ep.category
                disc = ep.discipline
                GENDERS_CODES[gender]
                self.progress_by_discipline[GENDERS_CODES[gender]][DISCIPLINE_MAP[disc]]["total_races"] += 1
                self.progress_by_discipline[GENDERS_CODES[gender]]["general"]["total_races"] += 1
                if not ep.top40().empty:
                    self.progress_by_discipline[GENDERS_CODES[gender]][DISCIPLINE_MAP[disc]]["finished_races"] += 1
                    self.progress_by_discipline[GENDERS_CODES[gender]]["general"]["finished_races"] += 1
