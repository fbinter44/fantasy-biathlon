"""
Classement d'une ligue = extrait du classement global, renuméroté
(backend/routers/classement.py::league_ranking).
"""

from backend.models.standings import PlayerPoints
from backend.routers.classement import league_ranking


def _player(user_id: str, total: int, rank: int) -> PlayerPoints:
    return PlayerPoints(
        user_id=user_id, username=user_id, total_points=total,
        men_points=0, women_points=0, globe_points=0, race_points=0, rank=rank,
    )


GLOBAL = [_player("a", 90, 1), _player("b", 80, 2), _player("c", 70, 3), _player("d", 60, 4)]


def test_keeps_only_members_and_renumbers():
    ranked = league_ranking(GLOBAL, {"b", "d"})
    assert [(p.user_id, p.rank) for p in ranked] == [("b", 1), ("d", 2)]


def test_keeps_points_unchanged():
    ranked = league_ranking(GLOBAL, {"c"})
    assert ranked[0].total_points == 70


def test_does_not_modify_global_ranking():
    league_ranking(GLOBAL, {"d"})
    assert GLOBAL[3].rank == 4  # le classement global (en cache) reste intact


def test_member_without_pronos_is_absent():
    assert league_ranking(GLOBAL, {"zzz"}) == []
