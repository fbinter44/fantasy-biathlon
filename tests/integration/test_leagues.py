"""
Tests d'intégration des routes /leagues.
"""

import pytest
from unittest.mock import patch


class TestGetMyLeagues:

    def test_requires_auth(self, client):
        resp = client.get("/leagues")
        assert resp.status_code in (401, 403)

    def test_returns_empty_list_when_no_leagues(self, client, auth_headers):
        resp = client.get("/leagues", headers=auth_headers)
        assert resp.status_code == 200
        assert resp.json() == []


class TestCreateLeague:

    def test_requires_auth(self, client):
        resp = client.post("/leagues", json={"name": "Test Club"})
        assert resp.status_code in (401, 403)

    def test_create_league_returns_201(self, client, auth_headers):
        resp = client.post("/leagues", headers=auth_headers, json={"name": "Les Chamois"})
        assert resp.status_code == 201
        data = resp.json()
        assert data["name"] == "Les Chamois"
        assert "league_id" in data
        assert "invite_code" in data
        assert len(data["invite_code"]) == 6

    def test_created_league_has_creator_as_owner(self, client, auth_headers):
        resp = client.post("/leagues", headers=auth_headers, json={"name": "Mon Club"})
        assert resp.json()["owner_id"] == "test001"

    def test_created_league_creator_is_member(self, client, auth_headers):
        resp = client.post("/leagues", headers=auth_headers, json={"name": "Mon Club"})
        members = [m["user_id"] for m in resp.json()["members"]]
        assert "test001" in members

    def test_missing_name_returns_422(self, client, auth_headers):
        resp = client.post("/leagues", headers=auth_headers, json={})
        assert resp.status_code == 422


def _add_league(league_id: str, members: str, invite_code: str):
    from tests.integration.conftest import TEST_LEAGUES
    TEST_LEAGUES.append({
        "league_id":   league_id,
        "league_name": f"Club {league_id}",
        "owner":       members.split(",")[0],
        "members":     members,
        "invite_code": invite_code,
    })


class TestGetLeague:

    def test_requires_auth(self, client):
        resp = client.get("/leagues/unknown_id_xyz")
        assert resp.status_code in (401, 403)

    def test_unknown_league_returns_404(self, client, auth_headers):
        resp = client.get("/leagues/unknown_id_xyz", headers=auth_headers)
        assert resp.status_code == 404

    def test_member_gets_details(self, client, auth_headers):
        from tests.integration.conftest import TEST_LEAGUES
        _add_league("leagueM", "other_user,test001", "MEMBER")
        try:
            resp = client.get("/leagues/leagueM", headers=auth_headers)
            assert resp.status_code == 200
            assert resp.json()["invite_code"] == "MEMBER"
        finally:
            TEST_LEAGUES.clear()

    def test_non_member_gets_404(self, client, auth_headers):
        """Pas de fuite des membres ni du code d'invitation hors de la ligue."""
        from tests.integration.conftest import TEST_LEAGUES
        _add_league("leagueX", "other_user", "SECRET")
        try:
            resp = client.get("/leagues/leagueX", headers=auth_headers)
            assert resp.status_code == 404
            assert "SECRET" not in resp.text
        finally:
            TEST_LEAGUES.clear()


class TestLeagueClassementAccess:
    """Le classement d'une ligue (pseudos + points) est réservé à ses membres."""

    def test_requires_auth(self, client):
        resp = client.get("/classement/league/leagueX")
        assert resp.status_code in (401, 403)

    def test_non_member_gets_404(self, client, auth_headers):
        from tests.integration.conftest import TEST_LEAGUES
        _add_league("leagueX", "other_user", "SECRET")
        try:
            resp = client.get("/classement/league/leagueX", headers=auth_headers)
            assert resp.status_code == 404
        finally:
            TEST_LEAGUES.clear()

    def test_unknown_league_gets_404(self, client, auth_headers):
        resp = client.get("/classement/league/unknown_xyz", headers=auth_headers)
        assert resp.status_code == 404


class TestGetMyLeaguesDetails:

    def test_requires_auth(self, client):
        resp = client.get("/leagues/details")
        assert resp.status_code in (401, 403)

    def test_returns_only_my_leagues_with_members(self, client, auth_headers):
        from tests.integration.conftest import TEST_LEAGUES
        _add_league("leagueA", "test001", "MINE01")
        _add_league("leagueB", "other_user,test001", "MINE02")
        _add_league("leagueC", "other_user", "NOTME1")
        try:
            resp = client.get("/leagues/details", headers=auth_headers)
            assert resp.status_code == 200
            data = resp.json()
            assert {lg["league_id"] for lg in data} == {"leagueA", "leagueB"}
            members_b = next(lg for lg in data if lg["league_id"] == "leagueB")["members"]
            assert {m["user_id"] for m in members_b} == {"other_user", "test001"}
        finally:
            TEST_LEAGUES.clear()


class TestJoinLeague:

    def test_requires_auth(self, client):
        resp = client.post("/leagues/join", json={"invite_code": "ABC123"})
        assert resp.status_code in (401, 403)

    def test_invalid_code_returns_404(self, client, auth_headers):
        resp = client.post("/leagues/join", headers=auth_headers,
                           json={"invite_code": "XXXXXX"})
        assert resp.status_code == 404

    def test_valid_code_joins_league(self, client, auth_headers):
        from tests.integration.conftest import TEST_LEAGUES
        TEST_LEAGUES.append({
            "league_id":   "league01",
            "league_name": "Club Invité",
            "owner":       "other_user",
            "members":     "other_user",
            "invite_code": "JOINME",
        })
        try:
            resp = client.post("/leagues/join", headers=auth_headers,
                               json={"invite_code": "JOINME"})
            assert resp.status_code == 200
            members = [m["user_id"] for m in resp.json()["members"]]
            assert "test001" in members
        finally:
            TEST_LEAGUES.clear()

    def test_already_member_returns_400(self, client, auth_headers):
        from tests.integration.conftest import TEST_LEAGUES
        TEST_LEAGUES.append({
            "league_id":   "league02",
            "league_name": "Déjà membre",
            "owner":       "test001",
            "members":     "test001",
            "invite_code": "ALREADY",
        })
        try:
            resp = client.post("/leagues/join", headers=auth_headers,
                               json={"invite_code": "ALREADY"})
            assert resp.status_code == 400
        finally:
            TEST_LEAGUES.clear()


class TestDeleteLeague:

    def test_requires_auth(self, client):
        resp = client.delete("/leagues/league01")
        assert resp.status_code in (401, 403)

    def test_non_owner_cannot_delete(self, client, auth_headers):
        from tests.integration.conftest import TEST_LEAGUES
        TEST_LEAGUES.append({
            "league_id":   "league03",
            "league_name": "Pas mon club",
            "owner":       "other_user",
            "members":     "other_user,test001",
            "invite_code": "NOTMINE",
        })
        try:
            resp = client.delete("/leagues/league03", headers=auth_headers)
            assert resp.status_code == 403
        finally:
            TEST_LEAGUES.clear()

    def test_owner_can_delete(self, client, auth_headers):
        from tests.integration.conftest import TEST_LEAGUES
        TEST_LEAGUES.append({
            "league_id":   "league04",
            "league_name": "Mon club",
            "owner":       "test001",
            "members":     "test001",
            "invite_code": "MYCLUB",
        })
        try:
            resp = client.delete("/leagues/league04", headers=auth_headers)
            assert resp.status_code == 204
        finally:
            TEST_LEAGUES.clear()

    def test_unknown_league_returns_404(self, client, auth_headers):
        resp = client.delete("/leagues/unknown_xyz", headers=auth_headers)
        assert resp.status_code == 404


class TestLeaveLeague:

    def test_owner_cannot_leave(self, client, auth_headers):
        from tests.integration.conftest import TEST_LEAGUES
        TEST_LEAGUES.append({
            "league_id":   "league05",
            "league_name": "Je suis owner",
            "owner":       "test001",
            "members":     "test001",
            "invite_code": "OWNER1",
        })
        try:
            resp = client.delete("/leagues/league05/leave", headers=auth_headers)
            assert resp.status_code == 400
        finally:
            TEST_LEAGUES.clear()

    def test_member_can_leave(self, client, auth_headers):
        from tests.integration.conftest import TEST_LEAGUES
        TEST_LEAGUES.append({
            "league_id":   "league06",
            "league_name": "Je suis membre",
            "owner":       "other_user",
            "members":     "other_user,test001",
            "invite_code": "LEAVE1",
        })
        try:
            resp = client.delete("/leagues/league06/leave", headers=auth_headers)
            assert resp.status_code == 204
        finally:
            TEST_LEAGUES.clear()
