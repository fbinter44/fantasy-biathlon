"""
Routes classement fantasy.

GET /classement                     → classement global (toutes ligues confondues)
GET /classement/league/{league_id}  → classement d'une ligue (membres uniquement) = extrait du global
GET /classement/evolution           → évolution du classement race par race
"""

from fastapi import APIRouter, Depends, HTTPException, Query

from backend.config import Settings, get_settings
from backend.dependencies import get_current_user
from backend.models.standings import PlayerPoints, VenueEvolution
from utils.biathlon_data import VENUES_NAMES
from backend.services.db import get_all_users, get_all_pronostics, get_all_leagues, get_all_race_pronostics, get_league_by_id
from backend.services.classement_cache import get_or_compute, pronos_fingerprint_seed
from core.ibu.client import IBUClient
from core.scoring.scoring_service import compute_all_players_points
from core.pronostics.pronostics_loader import load_pronostics_from_records, parse_pronostics
from core.pronostics.pronostics_builder import build_player_bets
from utils.sheets import parse_members   # utilitaire pur, pas de st.secrets

router = APIRouter(prefix="/classement", tags=["classement"])


def _ibu_client(settings: Settings, season: str | None = None) -> IBUClient:
    return IBUClient(season_code=season or settings.ibu_season_code)


def _rank_players(points_map: dict, username_map: dict) -> list[PlayerPoints]:
    ranked = sorted(points_map.values(), key=lambda pp: pp.total_points, reverse=True)
    result = []
    for i, pp in enumerate(ranked, start=1):
        result.append(PlayerPoints(
            user_id=pp.player,
            username=username_map.get(pp.player, pp.player),
            total_points=pp.total_points,
            men_points=pp.total_men_points,
            women_points=pp.total_women_points,
            globe_points=pp.bonus_globes,
            race_points=pp.race_points,
            rank=i,
        ))
    return result


def _id_username_seed(users: list[dict], ids: list[str]) -> list[str]:
    """Empreinte "qui est concerné" sensible au contenu (pas juste à l'identité) :
    inclut le username, pas que le user_id, pour qu'un changement de pseudo
    invalide bien le cache (il ne touche ni aux pronos ni aux résultats IBU,
    donc rien d'autre ne le ferait rafraîchir)."""
    ids_set = set(ids)
    return [f"{u['user_id']}:{u['username']}" for u in users if u["user_id"] in ids_set]


def _load_race_winner_data(settings: Settings, season: str):
    """Charge les pronos course + résultats IBU. Retourne (all_race_pronos, venues)."""
    all_race_pronos = get_all_race_pronostics(settings, season)
    client = _ibu_client(settings, season)
    client.competitions.load_venues_results()
    return all_race_pronos, client.competitions.venues


def _add_race_points(points_map: dict, all_race_pronos: dict, venues: list) -> None:
    """Injecte les points course dans chaque PlayerPoints du map."""
    for user_id, pp in points_map.items():
        user_pronos = all_race_pronos.get(user_id, {})
        pp.add_race_winner_points(user_pronos, venues)
        pp.compute_total_points()  # recalcul avec race_points inclus


@router.get("", response_model=list[PlayerPoints])
def global_classement(
    season: str = Query(None),
    settings: Settings = Depends(get_settings),
):
    return _global_ranking(settings, season or settings.ibu_season_code)


def _global_ranking(settings: Settings, s: str) -> list[PlayerPoints]:
    """Classement de tous les joueurs (mis en cache). Les points d'un joueur ne
    dépendent que de ses pronos et des résultats IBU, pas de sa ligue : le
    classement d'une ligue en est un simple extrait (voir league_classement)."""
    users = get_all_users(settings)
    all_member_ids = [u["user_id"] for u in users]
    username_map = {u["user_id"]: u["username"] for u in users}
    client = _ibu_client(settings, s)
    records = get_all_pronostics(settings, s)

    def compute() -> list[PlayerPoints]:
        if not records:
            return []  # personne n'a encore soumis de pronos pour cette saison
        df = load_pronostics_from_records(records)
        df_league = df[df["user_id"].isin(all_member_ids)]
        if df_league.empty:
            return []  # personne parmi les joueurs concernés n'a de pronos
        top5_h, top5_f, globes = parse_pronostics(df_league)
        predictions = build_player_bets(top5_h, top5_f, globes)

        men_st, women_st = client.load_standings()
        points_map = compute_all_players_points(predictions, men_st, women_st)

        all_race_pronos, venues = _load_race_winner_data(settings, s)
        _add_race_points(points_map, all_race_pronos, venues)

        return _rank_players(points_map, username_map)

    seed = _id_username_seed(users, all_member_ids) + pronos_fingerprint_seed(records)
    return get_or_compute(f"global_{s}.pkl", client, seed, compute)


@router.get("/league/{league_id}", response_model=list[PlayerPoints])
def league_classement(
    league_id: str,
    season: str = Query(None),
    current_user: str = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    s = season or settings.ibu_season_code
    league = get_league_by_id(league_id, settings)
    member_ids = set(parse_members(league["members"])) if league else set()
    # Réservé aux membres (pseudos + points de la ligue) ; même 404 qu'une ligue inexistante
    if current_user not in member_ids:
        raise HTTPException(status_code=404, detail="Ligue introuvable.")
    return league_ranking(_global_ranking(settings, s), member_ids)


def league_ranking(global_ranking: list[PlayerPoints], member_ids: set[str]) -> list[PlayerPoints]:
    """Extrait du classement global, renuméroté. Chaque ligue faisait auparavant
    son propre calcul complet (et son propre cache) : Mes Résultats en lançait
    un par ligue en parallèle, ~3s chacun."""
    members = [p for p in global_ranking if p.user_id in member_ids]
    return [p.model_copy(update={"rank": i}) for i, p in enumerate(members, start=1)]


@router.get("/evolution", response_model=list[VenueEvolution])
def classement_evolution(
    season: str = Query(None),
    settings: Settings = Depends(get_settings),
):
    return evolution_ranking(settings, season or settings.ibu_season_code)


def evolution_ranking(settings: Settings, s: str) -> list[VenueEvolution]:
    """Classement global après chaque week-end terminé (mis en cache). Utilisé
    aussi par le récap du week-end (backend/services/recap_notifications.py)."""
    users = get_all_users(settings)
    all_member_ids = [u["user_id"] for u in users]
    username_map = {u["user_id"]: u["username"] for u in users}
    client = _ibu_client(settings, s)
    records = get_all_pronostics(settings, s)

    def compute() -> list[VenueEvolution]:
        if not records:
            return []  # personne n'a encore soumis de pronos pour cette saison
        df = load_pronostics_from_records(records)
        df_league = df[df["user_id"].isin(all_member_ids)]
        if df_league.empty:
            return []  # personne parmi les joueurs concernés n'a de pronos
        top5_h, top5_f, globes = parse_pronostics(df_league)
        predictions = build_player_bets(top5_h, top5_f, globes)

        client.compute_evolutive_standings()

        # Pronos course chargés une seule fois
        all_race_pronos = get_all_race_pronostics(settings, s)

        evolution = []
        for venue_i, standings_by_gender in client.cumulated_standings.items():
            venue = client.competitions.venues[venue_i - 1]
            # Un point par week-end complet : toutes ses courses ont leurs
            # résultats (provisoires ou officiels). Un week-end en cours
            # n'apparaît qu'une fois sa dernière course arrivée.
            venue_done = bool(venue.epreuves) and all(
                ep.status() in ("provisoire", "terminee") for ep in venue.epreuves
            )
            if not venue_done:
                continue  # venue future ou en cours — pas de point à afficher

            location = venue.epreuves[0].location if venue.epreuves else ""
            name = VENUES_NAMES.get(location, location)

            men_st = standings_by_gender["Men"]
            women_st = standings_by_gender["Women"]
            points_map = compute_all_players_points(predictions, men_st, women_st)

            # Points course uniquement pour les venues 1..i (progressif)
            venues_so_far = client.competitions.venues[:venue_i]
            _add_race_points(points_map, all_race_pronos, venues_so_far)

            evolution.append(VenueEvolution(
                index=venue_i,
                name=name,
                start_date=str(venue.start_date),
                end_date=str(venue.end_date),
                players=_rank_players(points_map, username_map),
            ))

        return sorted(evolution, key=lambda v: v.index)

    seed = _id_username_seed(users, all_member_ids) + pronos_fingerprint_seed(records)
    return get_or_compute(f"evolution_{s}.pkl", client, seed, compute)
