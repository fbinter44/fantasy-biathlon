"""
Détecteurs des notifications hors course (planificateur : backend/services/notifier.py).

  📊 recap:<saison>-<n°>      — week-end terminé (toutes ses courses officielles) :
                                 points gagnés et place dans chaque ski club ;
  📅 deadline3/deadline0:<saison> — 3 jours avant la clôture des pronos saison,
                                 puis le dernier jour, aux joueurs qui ne les ont
                                 pas remplis en entier.

Comme pour les courses : pas de rattrapage une fois la fenêtre passée.
"""

from datetime import datetime, time, timedelta
from functools import partial

from backend.routers.classement import evolution_ranking, league_ranking
from backend.services.db import get_all_pronostics
from backend.services.notifier import Context, Event, Notification
from utils.biathlon_data import PARIS_WINTER, PRONOS_DEADLINE_BY_SEASON, VENUES_NAMES, split_top5

RECAP_WINDOW = timedelta(hours=24)   # après le départ de la dernière course du week-end
MAX_CLUBS_IN_RECAP = 3
DEADLINE_SEND_AT = time(12, 0)       # midi, heure de Paris
DEADLINE_WINDOW = timedelta(hours=6)

DAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]
MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet",
          "août", "septembre", "octobre", "novembre", "décembre"]


# ─── 📊 Récap du week-end ─────────────────────────────────────────────────────

def weekend_recaps(ctx: Context):
    season = ctx.settings.ibu_season_code
    for index, venue in enumerate(ctx.venues, start=1):
        if not venue.epreuves:
            continue
        last_start = max(ep.start_time for ep in venue.epreuves)
        if not timedelta(0) <= ctx.now - last_start < RECAP_WINDOW:
            continue
        for ep in venue.epreuves:
            ep.load_results()
        if all(ep.status(ctx.now) == "terminee" for ep in venue.epreuves):
            location = venue.epreuves[0].location
            name = VENUES_NAMES.get(location, location)
            yield Event(f"recap:{season}-{index:02d}", partial(_recap_notifications, index, name))


def _place(rank: int) -> str:
    return "1er" if rank == 1 else f"{rank}e"


def _move(before: int | None, after: int) -> str:
    if before is None:
        return ""
    gained = before - after
    if gained == 0:
        return " (stable)"
    word = "place" if abs(gained) == 1 else "places"
    return f" ({gained:+d} {word})"


def recap_body(points: int, club_lines: list[str]) -> str:
    # Les points saison peuvent aussi baisser (un athlète pronostiqué sort du top 10)
    gained = f"{points:+d} pts ce week-end." if points else "Pas de point gagné ce week-end."
    shown = club_lines[:MAX_CLUBS_IN_RECAP]
    more = " …" if len(club_lines) > MAX_CLUBS_IN_RECAP else ""
    return f"{gained} {' · '.join(shown)}{more}".strip()


def _recap_notifications(index: int, location: str, ctx: Context):
    evolution = evolution_ranking(ctx.settings, ctx.settings.ibu_season_code)
    current = next((v for v in evolution if v.index == index), None)
    if current is None:
        return  # classement du week-end pas encore calculable : rien à dire
    previous = max((v for v in evolution if v.index < index), key=lambda v: v.index, default=None)
    totals_before = {p.user_id: p.total_points for p in previous.players} if previous else {}
    totals_now = {p.user_id: p.total_points for p in current.players}

    # Classement de chaque club, avant et après le week-end
    club_ranks = []
    for name, members in ctx.clubs:
        after = {p.user_id: p.rank for p in league_ranking(current.players, members)}
        before = {p.user_id: p.rank for p in league_ranking(previous.players, members)} if previous else {}
        club_ranks.append((name, after, before, len(after)))

    for uid, prefs in ctx.recipients.items():
        if not prefs.weekend_recap or uid not in totals_now:
            continue  # pas de pronos saison : absent du classement
        lines = [
            f"{name} : {_place(after[uid])} sur {size}{_move(before.get(uid), after[uid])}"
            for name, after, before, size in club_ranks
            if uid in after
        ]
        if not lines:
            continue  # aucun ski club
        points = totals_now[uid] - totals_before.get(uid, 0)
        yield Notification(
            uid,
            f"📊 Bilan du week-end à {location}",
            recap_body(points, lines),
            url="/mes-resultats",
            tag=f"recap-{index}",
        )


# ─── 📅 Clôture des pronos saison ─────────────────────────────────────────────

def _send_time(deadline: datetime, days_before: int) -> datetime:
    day = deadline.astimezone(PARIS_WINTER).date() - timedelta(days=days_before)
    return datetime.combine(day, DEADLINE_SEND_AT, tzinfo=PARIS_WINTER)


def season_deadlines(ctx: Context):
    for season, deadline in PRONOS_DEADLINE_BY_SEASON.items():
        for days_before in (3, 0):
            if timedelta(0) <= ctx.now - _send_time(deadline, days_before) < DEADLINE_WINDOW:
                yield Event(
                    f"deadline{days_before}:{season}",
                    partial(_deadline_notifications, season, deadline, days_before),
                )


def pronos_complete(record: dict | None) -> bool:
    """Top 5 H et F et les 8 globes remplis (même règle que l'app à la connexion)."""
    if not record:
        return False
    top5 = split_top5(record.get("top5_h", "")) + split_top5(record.get("top5_f", ""))
    globes = [v for k, v in record.items() if k.startswith("globe_")]
    return all(top5) and bool(globes) and all(globes)


def deadline_text(deadline: datetime, days_before: int) -> tuple[str, str]:
    local = deadline.astimezone(PARIS_WINTER)
    hour = f"{local.hour}h{local.minute:02d}"
    if days_before == 0:
        return "📅 Dernier jour pour tes pronos saison", f"Clôture ce soir à {hour} : complète ton Top 5 et tes globes."
    date = f"{DAYS[local.weekday()]} {local.day} {MONTHS[local.month - 1]}"
    return (
        f"📅 Plus que {days_before} jours pour tes pronos saison",
        f"Clôture {date} à {hour} : complète ton Top 5 et tes globes.",
    )


def _deadline_notifications(season: str, deadline: datetime, days_before: int, ctx: Context):
    records = {r["user_id"]: r for r in get_all_pronostics(ctx.settings, season)}
    title, body = deadline_text(deadline, days_before)
    for uid, prefs in ctx.recipients.items():
        if prefs.season_deadline and not pronos_complete(records.get(uid)):
            yield Notification(uid, title, body, url="/pronostics/saison", tag=f"deadline-{season}")


RECAP_DETECTORS = [weekend_recaps, season_deadlines]
