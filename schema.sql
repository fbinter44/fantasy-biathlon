-- Schema PostgreSQL — Fantasy Biathlon
-- À exécuter dans Supabase : SQL Editor → New query → Run

CREATE TABLE IF NOT EXISTS users (
    user_id       TEXT PRIMARY KEY,
    username      TEXT UNIQUE NOT NULL,
    email         TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    reset_code    TEXT DEFAULT '',
    email_verified BOOLEAN NOT NULL DEFAULT FALSE,
    verify_token   TEXT DEFAULT '',
    verify_expires BIGINT DEFAULT 0
);

CREATE TABLE IF NOT EXISTS pronostics (
    user_id            TEXT NOT NULL,
    season             TEXT NOT NULL DEFAULT '2526',
    top5_h             TEXT DEFAULT '',
    top5_f             TEXT DEFAULT '',
    globe_sprint_h     TEXT DEFAULT '',
    globe_sprint_f     TEXT DEFAULT '',
    globe_pursuit_h    TEXT DEFAULT '',
    globe_pursuit_f    TEXT DEFAULT '',
    globe_individual_h TEXT DEFAULT '',
    globe_individual_f TEXT DEFAULT '',
    globe_mass_start_h TEXT DEFAULT '',
    globe_mass_start_f TEXT DEFAULT '',
    PRIMARY KEY (user_id, season)
);

CREATE TABLE IF NOT EXISTS leagues (
    league_id   TEXT PRIMARY KEY,
    league_name TEXT NOT NULL,
    owner       TEXT NOT NULL,
    members     TEXT DEFAULT '',
    invite_code TEXT UNIQUE NOT NULL
);

CREATE TABLE IF NOT EXISTS race_pronostics (
    user_id TEXT NOT NULL,
    race_id TEXT NOT NULL,
    ibu_id  TEXT NOT NULL,
    season  TEXT NOT NULL DEFAULT '2526',
    PRIMARY KEY (user_id, race_id, season)
);

-- ─── Migration saison (à exécuter sur une base existante) ────────────────────
-- ALTER TABLE pronostics ADD COLUMN IF NOT EXISTS season TEXT NOT NULL DEFAULT '2526';
-- ALTER TABLE pronostics DROP CONSTRAINT IF EXISTS pronostics_pkey;
-- ALTER TABLE pronostics ADD PRIMARY KEY (user_id, season);
--
-- ALTER TABLE race_pronostics ADD COLUMN IF NOT EXISTS season TEXT NOT NULL DEFAULT '2526';
-- ALTER TABLE race_pronostics DROP CONSTRAINT IF EXISTS race_pronostics_pkey;
-- ALTER TABLE race_pronostics ADD PRIMARY KEY (user_id, race_id, season);

-- ─── Migration confirmation email (à exécuter sur une base existante) ─────────
-- DEFAULT TRUE à l'ajout : les comptes déjà créés sont considérés comme activés,
-- puis on repasse le défaut à FALSE pour les nouveaux comptes.
-- ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT TRUE;
-- ALTER TABLE users ALTER COLUMN email_verified SET DEFAULT FALSE;
-- ALTER TABLE users ADD COLUMN IF NOT EXISTS verify_token TEXT DEFAULT '';
-- ALTER TABLE users ADD COLUMN IF NOT EXISTS verify_expires BIGINT DEFAULT 0;

-- ─── Notifications push (à exécuter sur une base existante aussi) ────────────
-- Un appareil abonné = un endpoint (adresse d'envoi chez le service de
-- notifications du navigateur). Supprimés avec le compte.
CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint   TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    p256dh     TEXT NOT NULL,
    auth       TEXT NOT NULL,
    user_agent TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user_id_idx ON push_subscriptions (user_id);

-- Préférences, valables sur tous les appareils du joueur. Pas de ligne = valeurs
-- par défaut (backend/models/notifications.py).
CREATE TABLE IF NOT EXISTS notification_prefs (
    user_id         TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    race_reminder   BOOLEAN NOT NULL DEFAULT TRUE,
    race_start      BOOLEAN NOT NULL DEFAULT FALSE,
    results         BOOLEAN NOT NULL DEFAULT TRUE,
    weekend_recap   BOOLEAN NOT NULL DEFAULT TRUE,
    season_deadline BOOLEAN NOT NULL DEFAULT TRUE
);

-- RLS activée sans aucune règle : l'API publique de Supabase (clé anon) n'y a
-- aucun accès ; seul le backend, connecté en direct à Postgres, les lit.
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_prefs ENABLE ROW LEVEL SECURITY;

-- Notifications déjà envoyées : une par (évènement, joueur). Garantit qu'une
-- notification ne part qu'une fois, même si deux backends tournent en même
-- temps (déploiement). Purgeable sans risque au-delà de quelques jours.
CREATE TABLE IF NOT EXISTS notifications_sent (
    key     TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (key, user_id)
);
ALTER TABLE notifications_sent ENABLE ROW LEVEL SECURITY;
