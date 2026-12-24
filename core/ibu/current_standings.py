from .current_standings_api import IBUCurrentStandingsAPI


class IBUCurrentStandings:
    """
    Standings actuels (en direct) d'une saison, par genre — récupérés en
    interrogeant l'API IBU en temps réel via IBUCurrentStandingsAPI.
    """

    def __init__(self, gender, season_code="2526", client=None):
        self.gender = gender
        self.season_code = season_code

        self.general = None
        self.sprint = None
        self.pursuit = None
        self.individual = None
        self.mass_start = None
        # Classements complets, par attribut (general, sprint…) : les attributs
        # ci-dessus s'arrêtent au top 20, utilisé partout ailleurs
        self.full = {}

        self._api = IBUCurrentStandingsAPI(season_code, client=client)

    def load_all(self):
        """
        Charge les standings de toutes les disciplines (top 20 + complets).
        """
        for attr, discipline in [
            ("general", "General"), ("sprint", "Sprint"), ("pursuit", "Pursuit"),
            ("individual", "Individual"), ("mass_start", "Mass Start"),
        ]:
            df = self._api.get_results(self.gender, discipline)
            self.full[attr] = df
            setattr(self, attr, df.head(20))

    def __repr__(self):
        return f"<BiathlonStandings {self.gender} {self.season_code}>"
