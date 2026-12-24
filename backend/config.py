"""
Configuration centrale de l'API — remplace st.secrets.

Lit les variables depuis le fichier .env à la racine du projet.
Créer un .env local (non versionné) avec les valeurs ci-dessous.
"""

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from functools import lru_cache

from utils.biathlon_data import current_ibu_season_code


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")

    # PostgreSQL
    database_url: str = ""

    # JWT
    jwt_secret: str = "change-me-in-production"
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 60 * 24 * 7   # 7 jours

    # Brevo (email) — brevo_sender doit être une adresse sur un domaine authentifié
    # dans Brevo (ex: support@clean-shot.app), sinon Brevo relaie via un domaine
    # technique brevosend.com au lieu d'envoyer réellement depuis cette adresse.
    brevo_api_key: str = ""
    brevo_sender: str = ""
    # Où atterrit le feedback joueurs — vide = repart vers brevo_sender par défaut.
    feedback_to_email: str = ""

    # URL du frontend — sert à construire le lien d'activation envoyé par email.
    # En local : FRONTEND_URL=http://localhost:3000 dans .env.
    frontend_url: str = "https://clean-shot.app"

    # IBU — vide = calculée automatiquement depuis la date (bascule le 1er nov.).
    # Ne renseigner IBU_SEASON_CODE dans .env / Railway que pour forcer une
    # saison précise (tests, rollback d'urgence) : ça désactive l'auto-bascule.
    ibu_season_code: str = ""

    # Admin — usernames (minuscules, séparés par des virgules) autorisés à
    # utiliser les routes /admin (ex: purge du cache). Aucun rôle en base :
    # juste une liste en config, vérifiée sur le compte JWT déjà connecté.
    admin_usernames: str = ""

    # Notifications push (Web Push / VAPID). Paire de clés générée une fois
    # (npx web-push generate-vapid-keys) ; vides = notifications désactivées.
    # La clé privée ne doit jamais quitter le serveur (ni git, ni le frontend).
    vapid_public_key: str = ""
    vapid_private_key: str = ""
    # Contact transmis aux services de notification (Google, Apple…) en cas de souci
    vapid_subject: str = "mailto:support@clean-shot.app"

    @field_validator("vapid_public_key", "vapid_private_key", mode="before")
    @classmethod
    def _clean_vapid_key(cls, value):
        """Espaces, retours à la ligne et guillemets collés avec la clé (copier-coller)."""
        return value.strip().strip("\"'").strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def _resolve_season_code(self) -> "Settings":
        if not self.ibu_season_code:
            self.ibu_season_code = current_ibu_season_code()
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
