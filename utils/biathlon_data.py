"""
Données statiques et helpers liés au domaine du biathlon.

Responsabilités :
- Chargement des données athlètes (JSON statique)
- Indexation par IBUId
- Mapping des drapeaux par code nation
- Mapping des noms de sites → noms simplifiés
- Helpers pour formater les labels athlètes et les TOP5
"""

from datetime import date, datetime, timedelta, timezone
import json
from pathlib import Path


# ---------------------------------------------------------
# 1) DEADLINE DES PRONOS
# ---------------------------------------------------------
#
# À compléter chaque année, en même temps que NB_VENUES_BY_SEASON ci-dessous,
# dès que le calendrier de la saison à venir est publié : veille de la 1ère
# course, 23:59. Pas d'automatisation ici — la date de la 1ère course varie
# et une erreur de calcul ouvrirait/fermerait les pronos au mauvais moment.
#
# Heure de Paris explicite : sans fuseau, le serveur (Railway, en UTC) fermait
# une heure après le frontend. Les deadlines tombant toujours fin novembre,
# c'est l'heure d'hiver (UTC+1) — décalage fixe, pas besoin de tzdata.

PARIS_WINTER = timezone(timedelta(hours=1))

PRONOS_DEADLINE_BY_SEASON: dict[str, datetime] = {
    "2526": datetime(2025, 11, 27, 23, 59, tzinfo=PARIS_WINTER),  # Veille de la 1ère course (Östersund, 28 nov 2025)
    "2627": datetime(2026, 11, 25, 23, 59, tzinfo=PARIS_WINTER),  # Veille de la 1ère course (Kontiolahti, 26 nov 2026)
}


def get_pronos_deadline(season_code: str) -> datetime | None:
    """Deadline des pronos pour une saison donnée, ou None si pas encore connue
    (calendrier de la saison pas encore publié — à ajouter dans PRONOS_DEADLINE_BY_SEASON)."""
    return PRONOS_DEADLINE_BY_SEASON.get(season_code)


def current_ibu_season_code(today: date | None = None) -> str:
    """Code de saison IBU en cours à partir de la date, ex. '2627' pour 2026/27.

    Miroir de `computeCurrentSeason` (frontend/lib/season.ts) côté frontend, pour que
    les deux stacks retombent toujours sur la même saison :
    - Oct → Avr : saison en cours (ex. Jan 2027 → saison 26/27)
    - Mai → Sept : hors-saison, on pointe déjà sur la saison suivante

    Note : ce calcul ne distingue pas explicitement Oct de Nov (mai→déc donnent
    tous `start_year = today.year`) — seul `computeCurrentSeason` a besoin de
    savoir précisément où bascule `isOffSeason`, pour afficher/masquer le sablier.
    """
    today = today or date.today()
    start_year = today.year - 1 if today.month < 5 else today.year
    return f"{start_year % 100:02d}{(start_year + 1) % 100:02d}"


def previous_season_code(season_code: str) -> str:
    """Code de la saison précédente, ex. '2627' → '2526'."""
    start = int(season_code[:2]) - 1
    end = int(season_code[2:]) - 1
    return f"{start % 100:02d}{end % 100:02d}"


# ---------------------------------------------------------
# 2) CHARGEMENT DES DONNÉES ATHLÈTES
# ---------------------------------------------------------

ATHLETES_FILE = Path("biathletes_data/athletes_info.json")

try:
    with ATHLETES_FILE.open(encoding="utf-8") as f:
        ATHLETES_INFO: dict[str, dict] = json.load(f)
except FileNotFoundError:
    ATHLETES_INFO = {}
    print(f"⚠️ Fichier introuvable : {ATHLETES_FILE}")


# Index par IBUId (accès rapide)
ATHLETES_BY_IBUID = {
    a["IBUId"]: a for a in ATHLETES_INFO.values()
}


# ---------------------------------------------------------
# 3) MAPPING DES DRAPEAUX
# ---------------------------------------------------------

FLAGS = {
    # Codes ISO classiques
    "AND": "🇦🇩", "ARG": "🇦🇷", "ARM": "🇦🇲", "AUS": "🇦🇺", "AUT": "🇦🇹",
    "BEL": "🇧🇪", "BIH": "🇧🇦", "BLR": "🇧🇾", "BRA": "🇧🇷", "BUL": "🇧🇬",
    "CAN": "🇨🇦", "CHI": "🇨🇱", "CHN": "🇨🇳", "CRO": "🇭🇷", "CZE": "🇨🇿",
    "DEN": "🇩🇰", "ESP": "🇪🇸", "EST": "🇪🇪", "FIN": "🇫🇮", "FRA": "🇫🇷",
    "GBR": "🇬🇧", "GEO": "🇬🇪", "GER": "🇩🇪", "GRE": "🇬🇷", "HUN": "🇭🇺",
    "IND": "🇮🇳", "IRL": "🇮🇪", "ITA": "🇮🇹", "JPN": "🇯🇵", "KAZ": "🇰🇿",
    "KEN": "🇰🇪", "KGZ": "🇰🇬", "KOR": "🇰🇷", "LAT": "🇱🇻", "LIE": "🇱🇮",
    "LTU": "🇱🇹", "LUX": "🇱🇺", "MAR": "🇲🇦", "MDA": "🇲🇩", "MEX": "🇲🇽",
    "MGL": "🇲🇳", "MKD": "🇲🇰", "NED": "🇳🇱", "NOR": "🇳🇴", "NZL": "🇳🇿",
    "POL": "🇵🇱", "POR": "🇵🇹", "PUR": "🇵🇷", "ROU": "🇷🇴", "RUS": "🇷🇺",
    "SLO": "🇸🇮", "SRB": "🇷🇸", "SUI": "🇨🇭", "SVK": "🇸🇰", "SWE": "🇸🇪",
    "THA": "🇹🇭", "TPE": "🇹🇼", "TUR": "🇹🇷", "UKR": "🇺🇦", "USA": "🇺🇸",
    "UZB": "🇺🇿",

    # Codes historiques / spéciaux
    "BRT": "🏳️", "CIS": "🏳️", "FRG": "🇩🇪", "GDR": "🇩🇪",
    "GRL": "🇬🇱", "LIB": "🇱🇧", "ROM": "🇷🇴", "TCH": "🇨🇿",
    "TST": "🏳️", "URS": "🏳️", "YUG": "🏳️",
}


# ---------------------------------------------------------
# 4) MAPPING DES SITES
# ---------------------------------------------------------

VENUES_NAMES = {
    "Swedish National Biathlon Arena": "Oestersund",
    "Biathlon Stadium Hochfilzen": "Hochfilzen",
    "Le Grand-Bornand Biathlon Arena": "Le Grand-Bornand",
    "Biathlon stadium « Sylvie Becaert »": "Le Grand-Bornand",  # nom IBU 2026/27
    "Sports Centre Triglav Pokljuka": "Pokljuka",
    "Suedtirol Olympic Arena Alto Adige": "Antholz-Anterselva",
    "ARENA am Rennsteig": "Oberhof",
    "Chiemgau Arena": "Ruhpolding",
    "Vysocina Arena": "Nove Mesto",
    "Biathlon Stadium Kontiolahti": "Kontiolahti",
    "Tehvandi Sport Center": "Otepaa",
    "Holmenkollen": "Oslo Holmenkollen",
}


# ---------------------------------------------------------
# 5) HELPERS
# ---------------------------------------------------------

COLUMN_RENAME = {
    "player": "Joueur",
    "top5_h": "Top 5 Hommes",
    "top5_f": "Top 5 Femmes",
    "globe_sprint_h": "Sprint H",
    "globe_sprint_f": "Sprint F",
    "globe_pursuit_h": "Poursuite H",
    "globe_pursuit_f": "Poursuite F",
    "globe_individual_h": "Individuel H",
    "globe_individual_f": "Individuel F",
    "globe_mass_start_h": "Mass Start H",
    "globe_mass_start_f": "Mass Start F",
}

GLOBE_COLS_H = [
        "Sprint H", "Poursuite H", "Individuel H", "Mass Start H"
    ]

GLOBE_COLS_F = [
        "Sprint F", "Poursuite F", "Individuel F", "Mass Start F"
    ]

RELAY_IDS = ["RL", "SR"]

GENDERS_CODES = {"SW": "Women", "SM": "Men"}

NB_VENUES_BY_SEASON = {
    '2526': 9,
    '2627': 10,
    '2728': 9
}

DISCIPLINE_MAP = {
    "SP": "sprint",
    "PU": "pursuit",
    "MS": "mass_start",
    "IN": "individual",
    "SI": "individual",   # certains formats individuels utilisent SI
}

DISCIPLINES_DISPLAY = [
    ("general", "Classement Général"),
    ("sprint", "Sprint"),
    ("pursuit", "Poursuite"),
    ("individual", "Individuel"),
    ("mass_start", "Mass Start")
]

DISCIPLINES_WINNERS = {
    "general": "top",
    "sprint": "sprint_winners",
    "pursuit": "pursuit_winners",
    "individual": "individual_winners",
    "mass_start": "mass_start_winners",
}


def athlete_label(ibuid: str) -> str:
    """Retourne un label lisible : '🇫🇷 Fillon Maillet Quentin'."""
    if not ibuid or ibuid not in ATHLETES_BY_IBUID:
        return ""
    info = ATHLETES_BY_IBUID[ibuid]
    flag = FLAGS.get(info["NAT"], "🏳️")
    return f"{flag} {info['FamilyName']} {info['GivenName']}"


# Séparation hommes / femmes
BIATHLETES_H = [ibu for ibu, a in ATHLETES_BY_IBUID.items() if a["GenderId"] == "M"]
BIATHLETES_F = [ibu for ibu, a in ATHLETES_BY_IBUID.items() if a["GenderId"] == "W"]

DISPLAY_H = [""] + [athlete_label(i) for i in BIATHLETES_H]
DISPLAY_F = [""] + [athlete_label(i) for i in BIATHLETES_F]

DISPLAY_TO_IBUID = {athlete_label(i): i for i in BIATHLETES_H + BIATHLETES_F}
DISPLAY_TO_IBUID[""] = ""


def format_top5(csv_string: str) -> str:
    """Transforme 'A,B,C,D,E' → '🇫🇷 A, 🇳🇴 B, ...'."""
    if not csv_string:
        return ""
    ibuids = csv_string.split(",")
    return ", ".join(athlete_label(i) for i in ibuids if i)


def split_top5(csv_string: str) -> list[str]:
    """Transforme 'A,B,C' → ['A','B','C','','']."""
    if not csv_string:
        return ["", "", "", "", ""]
    items = csv_string.split(",")
    items += [""] * (5 - len(items))
    return items[:5]


def ids_to_names(df, ids):
    return set(df[df["id"].isin(ids)]["name"].tolist())


def get_index(lst, value):
    return lst.index(value) if value in lst else 0
