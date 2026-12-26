"""
Détecteurs des notifications de course (planificateur : backend/services/notifier.py).

  ⏰ reminder:<race_id> — dans l'heure avant le départ, aux joueurs sans prono ;
  🏁 start:<race_id>    — au départ, aux joueurs avec un prono (désactivé d'office) ;
  🏆 results:<race_id>  — résultats officiels : vainqueur et bilan du prono de chacun.

Pas de rattrapage : un évènement manqué (backend arrêté) n'est plus envoyé
une fois sa fenêtre passée, une notification en retard serait trompeuse.
"""

import re
from datetime import datetime, timedelta
from functools import partial
from zoneinfo import ZoneInfo

from backend.services.notifier import Context, Event, Notification
from core.scoring.compute_points import RACE_WINNER_POINTS
from utils.biathlon_data import ATHLETES_BY_IBUID, VENUES_NAMES

# Rappel : envoyé au premier passage à moins d'1 h du départ, plus après
# REMINDER_LATEST (un « départ dans 3 min » n'aide plus à pronostiquer).
REMINDER_BEFORE = timedelta(minutes=60)
REMINDER_LATEST = timedelta(minutes=10)
START_WINDOW = timedelta(minutes=30)
RESULTS_WINDOW = timedelta(hours=12)

DISCIPLINES = {"SP": "Sprint", "PU": "Poursuite", "MS": "Mass Start", "IN": "Individuel", "SI": "Individuel"}
GENDERS = {"SW": "F", "SM": "H"}

try:
    PARIS = ZoneInfo("Europe/Paris")
except Exception:  # base des fuseaux absente : heure UTC plutôt que rien
    PARIS = None


# ─── Textes ───────────────────────────────────────────────────────────────────

def race_label(ep) -> str:
    """« Sprint F à Oberhof »."""
    disc = DISCIPLINES.get(ep.discipline, ep.discipline)
    gender = GENDERS.get(ep.category, "")
    location = VENUES_NAMES.get(ep.location, ep.location)
    return f"{disc} {gender} à {location}".replace("  ", " ")


def clock(dt: datetime) -> str:
    """Heure de Paris, « 14h30 »."""
    local = dt.astimezone(PARIS) if PARIS else dt
    return f"{local.hour}h{local.minute:02d}"


def athlete_name(ibu_id: str, results=None) -> str:
    """Nom de famille (« Jeanmonnot »), sinon le nom des résultats IBU."""
    info = ATHLETES_BY_IBUID.get(ibu_id)
    if info:
        return info["FamilyName"].title()
    if results is not None and not results.empty:
        row = results[results["ibu_id"].astype(str) == ibu_id]
        if not row.empty:
            return str(row.iloc[0]["name"])
    return ibu_id


def _rank(value) -> int | None:
    """Rang IBU (« 3 », « =3 ») → 3 ; None si non classé (DNF, DNS…)."""
    digits = re.sub(r"\D", "", str(value))
    return int(digits) if digits else None


def _ordinal(rank: int, women: bool) -> str:
    if rank == 1:
        return "1re" if women else "1er"
    return f"{rank}e"


def _tag(ep) -> str:
    # Même tag pour une course : les résultats remplacent le « départ » sur l'appareil
    return f"race-{ep.race_id}"


# ─── ⏰ Rappel avant la course ────────────────────────────────────────────────

def race_reminders(ctx: Context):
    for ep in ctx.races:
        left = ep.start_time - ctx.now
        if REMINDER_LATEST <= left <= REMINDER_BEFORE:
            yield Event(f"reminder:{ep.race_id}", partial(_reminder_notifications, ep))


def _reminder_notifications(ep, ctx: Context):
    minutes = round((ep.start_time - ctx.now).total_seconds() / 60)
    delay = "1 h" if minutes >= 50 else f"{minutes} min"
    for uid, prefs in ctx.recipients.items():
        if not prefs.race_reminder or ep.race_id in ctx.race_pronos.get(uid, {}):
            continue
        yield Notification(
            uid,
            f"⏰ {race_label(ep)} dans {delay}",
            f"Tu n'as pas encore fait ton prono. Départ à {clock(ep.start_time)}.",
            url="/pronostics/course",
            tag=_tag(ep),
        )


# ─── 🏁 Départ ────────────────────────────────────────────────────────────────

def race_starts(ctx: Context):
    for ep in ctx.races:
        if timedelta(0) <= ctx.now - ep.start_time < START_WINDOW:
            yield Event(f"start:{ep.race_id}", partial(_start_notifications, ep))


def _start_notifications(ep, ctx: Context):
    for uid, prefs in ctx.recipients.items():
        pick = ctx.race_pronos.get(uid, {}).get(ep.race_id)
        if not prefs.race_start or not pick:
            continue
        yield Notification(
            uid,
            f"🏁 C'est parti : {race_label(ep)}",
            f"Ton prono : {athlete_name(pick)}. Résultats dès l'arrivée.",
            url="/ligue/pronostics?vue=courses" if uid in ctx.club_members else "/calendrier",
            tag=_tag(ep),
        )


# ─── 🏆 Résultats officiels ───────────────────────────────────────────────────

def race_results(ctx: Context):
    for ep in ctx.races:
        if not timedelta(0) <= ctx.now - ep.start_time < RESULTS_WINDOW:
            continue
        ep.load_results()
        # « terminee » : OFFICIAL, ou jamais homologuée dans les délais de suivi
        # (même règle que l'affichage dans l'app)
        if ep.status(ctx.now) != "terminee":
            continue
        winners = ep.results[ep.results["rank"].astype(str) == "1"]
        if winners.empty:
            continue
        winner = str(winners.iloc[0]["ibu_id"])
        yield Event(f"results:{ep.race_id}", partial(_results_notifications, ep, winner))


def _results_notifications(ep, winner: str, ctx: Context):
    results = ep.results
    women = ep.category == "SW"
    winner_name = athlete_name(winner, results)
    of = "d'" if winner_name[:1].upper() in "AEIOUYÂÉÈÊÎÔÛ" else "de "
    title = f"🏆 {race_label(ep)} : victoire {of}{winner_name}"
    for uid, prefs in ctx.recipients.items():
        if not prefs.results:
            continue
        pick = ctx.race_pronos.get(uid, {}).get(ep.race_id)
        if not pick:
            body = "Tu n'avais pas de prono sur cette course."
        elif pick == winner:
            body = f"Ton prono était le bon : +{RACE_WINNER_POINTS} pts 🎉"
        else:
            row = results[results["ibu_id"].astype(str) == pick]
            rank = _rank(row.iloc[0]["rank"]) if not row.empty else None
            name = athlete_name(pick, results)
            if rank:
                body = f"Ton prono {name} : {_ordinal(rank, women)}."
            else:
                body = f"Ton prono {name} n'est pas classé{'e' if women else ''}."
        yield Notification(uid, title, body, url="/calendrier", tag=_tag(ep))


RACE_DETECTORS = [race_reminders, race_starts, race_results]
