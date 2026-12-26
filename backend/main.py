"""
Point d'entrée FastAPI — Clean Shot API.

Lancer en dev :
    uvicorn api.main:app --reload

Swagger UI : http://localhost:8000/docs
"""

import logging
import os
import threading
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from slowapi.errors import RateLimitExceeded

from backend.config import get_settings
from backend.rate_limit import limiter
from backend.routers import auth, standings, pronostics, classement, leagues, athletes, calendar, race_pronostics, score, admin, notifications
from backend.services import db
from backend.services import notifier
from backend.services.push import vapid_problem
from core.ibu.client import IBUClient

_logger = logging.getLogger("uvicorn.error")  # logger déjà branché sur la sortie par uvicorn


def _warm_up() -> None:
    """
    Le cache disque est vidé à chaque déploiement Railway : sans préchauffage,
    les premiers visiteurs attendaient ~10s (données IBU retéléchargées course
    par course, connexion à la base à ouvrir). On fait ce travail en arrière-
    plan dès le démarrage ; une requête qui arrive entre-temps fonctionne
    normalement (au pire, elle attend le même calcul).
    """
    start = time.perf_counter()
    try:
        settings = get_settings()
        with db._conn(settings):
            pass  # ouvre une 1ère connexion à la base
        season = settings.ibu_season_code
        client = IBUClient(season_code=season)
        client.load_standings()
        client.get_data_version()  # charge calendrier + résultats de la saison
        athletes.warm_up(season)  # inclut la saison précédente
        _logger.info("🔥 Préchauffage terminé en %.1f s", time.perf_counter() - start)
    except Exception:
        _logger.exception("Préchauffage en échec (sans gravité : les requêtes rechargeront les données)")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Clés de notification mal copiées : on le dit tout de suite dans les logs
    problem = vapid_problem(get_settings())
    if problem:
        _logger.error("🔔 Notifications push : %s", problem)
    if os.getenv("WARMUP_ON_STARTUP", "1") != "0":
        threading.Thread(target=_warm_up, name="warm-up", daemon=True).start()
    # Désactivé par défaut : à activer sur Railway seulement (voir notifier.py)
    scheduler = os.getenv("NOTIFICATIONS_SCHEDULER") == "1"
    if scheduler:
        notifier.start()
    yield
    if scheduler:
        notifier.stop()


app = FastAPI(
    title="Clean Shot API",
    description="Backend FastAPI pour l'app Fantasy Biathlon.",
    version="1.0.0",
    lifespan=lifespan,
)

# ---------------------------------------------------------
# Rate limiting (auth) — voir backend/rate_limit.py
# ---------------------------------------------------------
app.state.limiter = limiter


@app.exception_handler(RateLimitExceeded)
async def rate_limit_handler(request: Request, exc: RateLimitExceeded) -> JSONResponse:
    return JSONResponse(status_code=429, content={"detail": "Trop de tentatives, réessaie dans un instant."})

# ---------------------------------------------------------
# CORS — à restreindre en production avec l'URL Next.js réelle
# ---------------------------------------------------------
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "https://clean-shot.app",
        "https://www.clean-shot.app",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------------------------------------------------------
# Mesure des temps de réponse
#  - une ligne de log par requête (visible dans les logs Railway) ;
#  - en-tête Server-Timing : le navigateur (onglet Network → Timing)
#    distingue ainsi le temps passé sur le serveur du temps réseau.
# ---------------------------------------------------------
SLOW_REQUEST_MS = 1000


@app.middleware("http")
async def timing_middleware(request: Request, call_next):
    start = time.perf_counter()
    response = await call_next(request)
    duration_ms = (time.perf_counter() - start) * 1000

    response.headers["Server-Timing"] = f"app;dur={duration_ms:.0f}"
    response.headers["Timing-Allow-Origin"] = "*"

    if request.method != "OPTIONS":
        size_kb = int(response.headers.get("content-length", 0)) / 1024
        flag = " 🐢 LENT" if duration_ms >= SLOW_REQUEST_MS else ""
        _logger.info(
            "⏱ %s %s → %s en %.0f ms (%.0f Ko)%s",
            request.method, request.url.path, response.status_code, duration_ms, size_kb, flag,
        )
    return response

# ---------------------------------------------------------
# Routers
# ---------------------------------------------------------
app.include_router(auth.router)
app.include_router(athletes.router)
app.include_router(standings.router)
app.include_router(pronostics.router)
app.include_router(classement.router)
app.include_router(leagues.router)
app.include_router(calendar.router)
app.include_router(race_pronostics.router)
app.include_router(score.router)
app.include_router(admin.router)
app.include_router(notifications.router)


@app.get("/", tags=["health"])
def root():
    return {"status": "ok", "version": "1.0.0"}
