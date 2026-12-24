"""
Routes notifications push.

GET    /notifications               → clé publique VAPID + préférences du joueur
PUT    /notifications/prefs         → enregistre les préférences
PUT    /notifications/subscription  → abonne l'appareil courant
DELETE /notifications/subscription  → désabonne l'appareil courant
POST   /notifications/test          → notification de test sur tous ses appareils
"""

from fastapi import APIRouter, Depends, HTTPException, Request, Response

from backend.config import Settings, get_settings
from backend.dependencies import get_current_user
from backend.models.notifications import (
    NotificationPrefs, NotificationSettings, PushEndpointBody, PushSubscriptionBody, TestResult,
)
from backend.rate_limit import limiter
from backend.services.db import (
    delete_push_subscription, get_notification_prefs, upsert_notification_prefs, upsert_push_subscription,
)
from backend.services.push import is_allowed_endpoint, push_configured, send_to_user

router = APIRouter(prefix="/notifications", tags=["notifications"])


def _prefs(user_id: str, settings: Settings) -> NotificationPrefs:
    row = get_notification_prefs(user_id, settings)
    return NotificationPrefs(**row) if row else NotificationPrefs()


@router.get("", response_model=NotificationSettings)
def get_settings_for_user(
    settings: Settings = Depends(get_settings),
    user_id: str = Depends(get_current_user),
):
    return NotificationSettings(
        vapid_public_key=settings.vapid_public_key if push_configured(settings) else "",
        prefs=_prefs(user_id, settings),
    )


@router.put("/prefs", response_model=NotificationPrefs)
def update_prefs(
    body: NotificationPrefs,
    settings: Settings = Depends(get_settings),
    user_id: str = Depends(get_current_user),
):
    upsert_notification_prefs(user_id, body.model_dump(), settings)
    return body


@router.put("/subscription", status_code=204)
def subscribe(
    request: Request,
    body: PushSubscriptionBody,
    settings: Settings = Depends(get_settings),
    user_id: str = Depends(get_current_user),
):
    if not is_allowed_endpoint(body.endpoint):
        raise HTTPException(status_code=400, detail="Service de notification non reconnu.")
    user_agent = (request.headers.get("user-agent") or "")[:300]
    upsert_push_subscription(user_id, body.endpoint, body.keys.p256dh, body.keys.auth, user_agent, settings)
    return Response(status_code=204)


@router.delete("/subscription", status_code=204)
def unsubscribe(
    body: PushEndpointBody,
    settings: Settings = Depends(get_settings),
    user_id: str = Depends(get_current_user),
):
    delete_push_subscription(body.endpoint, settings, user_id=user_id)
    return Response(status_code=204)


@router.post("/test", response_model=TestResult)
@limiter.limit("10/hour")
def send_test(
    request: Request,
    settings: Settings = Depends(get_settings),
    user_id: str = Depends(get_current_user),
):
    if not push_configured(settings):
        raise HTTPException(status_code=503, detail="Les notifications ne sont pas encore configurées sur le serveur.")
    sent = send_to_user(
        user_id, "Clean Shot", "🎯 Les notifications marchent sur cet appareil !", settings,
        url="/compte", tag="test",
    )
    return TestResult(sent=sent)
