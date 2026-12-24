"""
Modèles Pydantic — Notifications push (Web Push).
"""

from pydantic import BaseModel, Field


class NotificationPrefs(BaseModel):
    """Notifications voulues par le joueur, valables sur tous ses appareils.
    Valeurs par défaut = réglage d'un joueur qui n'a encore rien choisi."""
    race_reminder: bool = True     # course dans 1 h et pas de prono
    race_start: bool = False       # départ d'une course pronostiquée
    results: bool = True           # résultats officiels d'une course
    weekend_recap: bool = True     # récap du week-end dans ses ski clubs
    season_deadline: bool = True   # date limite des pronos saison


class NotificationSettings(BaseModel):
    # Clé publique VAPID, pour s'abonner depuis le navigateur. Vide = envoi
    # pas configuré côté serveur (VAPID_PRIVATE_KEY / VAPID_PUBLIC_KEY absentes).
    vapid_public_key: str
    prefs: NotificationPrefs


class PushKeys(BaseModel):
    p256dh: str = Field(min_length=1, max_length=200)
    auth: str = Field(min_length=1, max_length=100)


class PushSubscriptionBody(BaseModel):
    """Abonnement d'un appareil, tel que renvoyé par PushSubscription.toJSON()."""
    endpoint: str = Field(min_length=1, max_length=1000)
    keys: PushKeys


class PushEndpointBody(BaseModel):
    endpoint: str = Field(min_length=1, max_length=1000)


class TestResult(BaseModel):
    sent: int  # appareils qui ont reçu la notification de test
