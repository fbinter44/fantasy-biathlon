"""
Configuration des tests d'intégration.

On mocke api.services.db directement — chaque router importe ses fonctions
depuis ce module, donc un seul point de patch suffit.
"""

import os

# Pas de préchauffage au démarrage de l'app en test (il appellerait l'IBU et la
# vraie base) — voir _warm_up dans backend/main.py.
os.environ["WARMUP_ON_STARTUP"] = "0"

import pytest
import bcrypt
from contextlib import ExitStack
from unittest.mock import patch
from fastapi.testclient import TestClient

from backend.main import app
from backend.config import Settings, get_settings
from backend.rate_limit import limiter


# ─── Données de test ─────────────────────────────────────────────────────────

def _hash(pwd: str) -> str:
    return bcrypt.hashpw(pwd.encode(), bcrypt.gensalt()).decode()

TEST_USERS = [
    {
        "user_id":       "test001",
        "username":      "testuser",
        "email":         "test@example.com",
        "password_hash": _hash("password123"),
        "reset_code":    "",
        "email_verified": True,
        "verify_token":  "",
        "verify_expires": 0,
    }
]
TEST_PRONOSTICS = [
    {
        "user_id":             "test001",
        "top5_h":              "A,B,C,D,E",
        "top5_f":              "F,G,H,I,J",
        "globe_sprint_h":      "A", "globe_sprint_f":      "F",
        "globe_pursuit_h":     "B", "globe_pursuit_f":     "G",
        "globe_individual_h":  "C", "globe_individual_f":  "H",
        "globe_mass_start_h":  "D", "globe_mass_start_f":  "I",
    }
]
TEST_LEAGUES: list[dict] = []

FAKE_SETTINGS = Settings(
    database_url="postgresql://fake/test",
    jwt_secret="test-secret-for-testing-only",
    brevo_api_key="fake",
    brevo_sender="test@example.com",
    ibu_season_code="2526",
)


# ─── Fonctions de mock db ─────────────────────────────────────────────────────

def _get_user_by_identifier(identifier: str, *a, **kw):
    identifier = identifier.lower()
    return next(
        (u for u in TEST_USERS if u["username"] == identifier or u["email"] == identifier),
        None,
    )

def _get_user_by_id(user_id: str, *a, **kw):
    return next((u for u in TEST_USERS if u["user_id"] == user_id), None)

def _get_all_users(*a, **kw):
    return list(TEST_USERS)

def _username_exists(username: str, *a, **kw):
    return any(u["username"] == username.lower() for u in TEST_USERS)

def _email_exists(email: str, *a, **kw):
    return any(u["email"] == email.lower() for u in TEST_USERS)

def _create_user(user_id, username, email, password_hash, verify_token, verify_expires, *a, **kw):
    TEST_USERS.append({"user_id": user_id, "username": username,
                        "email": email, "password_hash": password_hash, "reset_code": "",
                        "email_verified": False, "verify_token": verify_token,
                        "verify_expires": verify_expires})

def _delete_user(user_id, *a, **kw):
    TEST_USERS[:] = [u for u in TEST_USERS if u["user_id"] != user_id]

def _delete_expired_unverified(username, email, now, *a, **kw):
    TEST_USERS[:] = [
        u for u in TEST_USERS
        if u["email_verified"] or u["verify_expires"] >= now
        or (u["username"] != username.lower() and u["email"] != email.lower())
    ]

def _get_user_by_verify_token(token, *a, **kw):
    return next((u for u in TEST_USERS if token and u["verify_token"] == token), None)

def _set_verify_token(user_id, token, expires, *a, **kw):
    for u in TEST_USERS:
        if u["user_id"] == user_id:
            u["verify_token"], u["verify_expires"] = token, expires

def _mark_email_verified(user_id, *a, **kw):
    for u in TEST_USERS:
        if u["user_id"] == user_id:
            u["email_verified"], u["verify_token"], u["verify_expires"] = True, "", 0

def _update_user_field(user_id, field, value, *a, **kw):
    for u in TEST_USERS:
        if u["user_id"] == user_id:
            u[field] = value

def _get_all_pronostics(*a, **kw):
    return list(TEST_PRONOSTICS)

def _get_pronostics_by_user(user_id: str, *a, **kw):
    return next((p for p in TEST_PRONOSTICS if p["user_id"] == user_id), None)

def _upsert_pronostics(user_id, *a, **kw):
    pass

def _get_all_leagues(*a, **kw):
    return list(TEST_LEAGUES)

def _get_league_by_id(league_id: str, *a, **kw):
    return next((lg for lg in TEST_LEAGUES if lg["league_id"] == league_id), None)

def _get_league_by_invite_code(code: str, *a, **kw):
    return next((lg for lg in TEST_LEAGUES if lg.get("invite_code") == code), None)

def _create_league(league_id, name, owner, members, invite_code, *a, **kw):
    TEST_LEAGUES.append({"league_id": league_id, "league_name": name,
                          "owner": owner, "members": members, "invite_code": invite_code})

def _update_league_members(league_id, members_str, *a, **kw):
    for lg in TEST_LEAGUES:
        if lg["league_id"] == league_id:
            lg["members"] = members_str

def _delete_league_by_id(league_id, *a, **kw):
    TEST_LEAGUES[:] = [lg for lg in TEST_LEAGUES if lg["league_id"] != league_id]


# ─── Fixture principale ───────────────────────────────────────────────────────

_DB_MOCKS = {
    "get_all_users":             _get_all_users,
    "get_user_by_id":            _get_user_by_id,
    "get_user_by_identifier":    _get_user_by_identifier,
    "username_exists":           _username_exists,
    "email_exists":              _email_exists,
    "create_user":               _create_user,
    "delete_user":               _delete_user,
    "delete_expired_unverified": _delete_expired_unverified,
    "get_user_by_verify_token":  _get_user_by_verify_token,
    "set_verify_token":          _set_verify_token,
    "mark_email_verified":       _mark_email_verified,
    "update_user_field":         _update_user_field,
    "get_all_pronostics":        _get_all_pronostics,
    "get_pronostics_by_user":    _get_pronostics_by_user,
    "upsert_pronostics":         _upsert_pronostics,
    "get_all_leagues":           _get_all_leagues,
    "get_league_by_id":          _get_league_by_id,
    "get_league_by_invite_code": _get_league_by_invite_code,
    "create_league":             _create_league,
    "update_league_members":     _update_league_members,
    "delete_league_by_id":       _delete_league_by_id,
}

_ROUTERS = [
    "backend.routers.auth",
    "backend.routers.pronostics",
    "backend.routers.leagues",
    "backend.routers.classement",
    "backend.routers.score",
    # get_league_mates()/deadline_passed() (règle de confidentialité partagée
    # par /pronostics et /score) appellent get_all_leagues() depuis ce module,
    # pas depuis le router — sans ça, le mock ne s'applique jamais et la vraie
    # DB (inexistante en test) est appelée.
    "backend.services.privacy",
]


@pytest.fixture
def client():
    # Le limiter slowapi est un singleton module-level partagé par tout le
    # processus pytest — sans reset, le quota (ex. 10/minute sur /auth/login)
    # se cumule entre tests indépendants et finit par renvoyer des 429 en
    # cascade sur des tests qui n'ont rien à voir avec le rate limiting.
    limiter.reset()
    with ExitStack() as stack:
        for router in _ROUTERS:
            for fn_name, fn in _DB_MOCKS.items():
                try:
                    stack.enter_context(patch(f"{router}.{fn_name}", side_effect=fn))
                except AttributeError:
                    pass  # ce router n'importe pas cette fonction

        stack.enter_context(patch("backend.routers.auth.send_reset_email", return_value=True))
        stack.enter_context(patch("backend.routers.auth.send_verification_email", return_value=True))

        # patch("backend.config.get_settings", ...) ne suffit PAS : chaque
        # router fait `from backend.config import get_settings`, donc résout
        # sa propre référence locale à l'import — patcher l'attribut du
        # module backend.config n'a aucun effet sur `Depends(get_settings)`
        # déjà lié dans les routes. app.dependency_overrides est la bonne
        # façon FastAPI de surcharger une dépendance : indexé par l'objet
        # fonction lui-même (le même partout, un seul import réel), donc ça
        # s'applique à tous les routers d'un coup, quel que soit l'ordre
        # d'import. Sans ce fix, les tests tournaient avec les VRAIS
        # settings de prod (DB Supabase, JWT secret, clé Brevo, saison IBU
        # réelle) au lieu de FAKE_SETTINGS — bug de fuite/isolation sérieux.
        app.dependency_overrides[get_settings] = lambda: FAKE_SETTINGS

        try:
            with TestClient(app) as c:
                yield c
        finally:
            app.dependency_overrides.pop(get_settings, None)


@pytest.fixture
def auth_token(client):
    resp = client.post("/auth/login", json={
        "identifier": "testuser",
        "password":   "password123",
    })
    assert resp.status_code == 200, resp.json()
    return resp.json()["access_token"]


@pytest.fixture
def auth_headers(auth_token):
    return {"Authorization": f"Bearer {auth_token}"}
