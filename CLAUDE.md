# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Running the app

### Backend (FastAPI)
```bash
python -m uvicorn backend.main:app --reload
# → http://localhost:8000/docs
```

### Frontend (Next.js)
```bash
cd frontend
npm run dev
# → http://localhost:3000
```

The project uses Python 3.12 and Node.js 24.

## Architecture overview

This is a French-language **Fantasy Biathlon** app. Users predict biathlon season winners before the deadline, earn points based on accuracy, and compete in leagues.

Stack: **FastAPI + Next.js + PostgreSQL (Supabase)**.

### Deployment

- **Frontend**: Vercel — project setting *Root Directory* = `frontend` (no `vercel.json`)
- **Backend**: Railway, built by Railpack (`railpack.json` at root for the start command, `requirements.txt` installed automatically). Not `railway.json`: Railway stopped reading it (Config as Code) after 2027-01-01. Healthcheck path `/` and restart policy are set in the Railway dashboard.
- **Database**: Supabase PostgreSQL — use the **Session pooler** connection string in `DATABASE_URL` (Railway is IPv4-only)

### Directory structure

```
backend/          FastAPI app (routers, services, models, config)
core/             Business logic — framework-agnostic
  ibu/            IBU API client
  scoring/        Points computation engine
  pronostics/     Prediction loading & building
frontend/         Next.js app (own package.json, node_modules, configs)
  app/            App Router pages
  components/     React components (Header, Logo, AppGuard, SeasonGuard…)
  context/        React contexts (AuthContext, SeasonContext)
  lib/            API client (lib/api.ts), season utils (lib/season.ts)
  tests/          Vitest tests
utils/            Shared Python constants & helpers (biathlon_data, cache_helpers, api_helpers, sheets)
biathletes_data/  Static athlete master list (athletes_info.json)
scripts/          One-off data utilities
tests/
  unit/           pytest unit tests (scoring, biathlon data)
  integration/    pytest integration tests (require live DB)
```

### Backend (`backend/`)

**Entry point**: `backend/main.py` — FastAPI app with CORS middleware.

**Routers**: `auth`, `pronostics`, `classement`, `leagues`, `standings`, `athletes`, `calendar`, `race_pronostics`, `score`, `admin`, `notifications`

**Config** (`backend/config.py`): `pydantic-settings` reads from `.env`. Key vars:
- `DATABASE_URL` — PostgreSQL connection string (Supabase session pooler)
- `JWT_SECRET` — token signing key
- `BREVO_API_KEY` / `BREVO_SENDER` — transactional email (account activation, password reset)
- `FRONTEND_URL` — base URL used in the activation link (default `https://clean-shot.app`; set `http://localhost:3000` locally)
- `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` — Web Push keys (generated once with `npx web-push generate-vapid-keys`; empty = notifications disabled). Never change them once players have subscribed: every subscription would break. The private key must stay server-side. Sending: `backend/services/push.py` (only known push-service hosts are accepted), display: `frontend/public/sw.js`.
- `NOTIFICATIONS_SCHEDULER` — `1` starts the push-notification scheduler (`backend/services/notifier.py`, a check every 5 min; race detectors in `backend/services/race_notifications.py`, weekend recap and season-deadline reminders in `recap_notifications.py`; detectors only read the cached IBU calendar, the DB is queried only when a race event is due). Set it on Railway only: a local backend shares the production database and would send real notifications to players. Each notification is claimed in `notifications_sent` before sending, so it is never sent twice.
- `IBU_SEASON_CODE` — optional; when unset, computed automatically from the date via `current_ibu_season_code()` (`utils/biathlon_data.py`), which switches on Nov 1st and mirrors `computeCurrentSeason()` in `frontend/lib/season.ts`. Set explicitly only to force a specific season (tests, emergency rollback).

**DB service** (`backend/services/db.py`): `psycopg2.ThreadedConnectionPool` singleton. Appends `?sslmode=require` if not present. All DB functions take `Settings` as a parameter (injected via FastAPI dependency).

**Auth**: JWT (python-jose), bcrypt password hashing. Tokens expire after 7 days. New accounts start unverified (`users.email_verified`): registration emails a 24h activation link to `/verify-email?token=…`, and `/auth/login` returns 403 until the account is activated.

### Core layer (`core/`)

**IBU API** (`core/ibu/`) — wraps `https://bw.biathlonresults.com`. `IBUClient` is the single entry point:
- `load_standings()` → current World Cup standings (top 10 per discipline, per gender)
- `load_results()` → per-race results via venues/competitions
- `compute_cumulated_scores()` / `compute_evolutive_standings()` → standings reconstructed race by race
- `get_season_progress()` → races completed vs. total per discipline

Caching: standings pickled under `cache/cache_standings/`, refreshed only when cache pre-dates the last completed race (5-hour grace period). Venues/results cached in `cache/cache_venues` and `cache/cache_results`.

**Scoring** (`core/scoring/`):
- `compute_regular_points`: each predicted athlete in actual top 10 earns points from `POINTS_TABLE[real_rank - 1]`. +50 bonus if predicted rank == real rank.
- Globe winner correct: +50 per discipline per gender.
- `PlayerPoints` accumulates total for the fantasy leaderboard.

**Static athlete data** — `biathletes_data/athletes_info.json` is the master list. IBUId is the canonical athlete identifier throughout the app.

### Frontend (`frontend/`)

Next.js 16 App Router (Turbopack), React 19, Tailwind 4, ESLint 9 flat config (`eslint.config.mjs`). All API calls go through `lib/api.ts` which reads `NEXT_PUBLIC_API_URL`.

Pages: `login`, `pronostics` (mes pronos — hub + `pronostics/saison`, `pronostics/course`), `ligue/pronostics` (pronos du ski club), `ligue/biathlete` (focus biathlète), `ligue/classement` (+ `ligue/classement/detail`), `classement` (classements généraux IBU), `ligues`, `compte`, `reglement`, `reset-password`, `verify-email`.

Charts use Recharts. Country flags use `flag-icons`.

### Key constants (`utils/biathlon_data.py`) — used by both stacks

- `DISCIPLINES_DISPLAY` — ordered list of `(attr, display_name)` pairs
- `DISCIPLINES_WINNERS` — maps discipline attr → prediction field name
- `BIATHLETES_H` / `BIATHLETES_F` — IBUIds split by gender
- Season code `"2526"` = season 2025/26

### Tests

```bash
python -m pytest tests/unit/
python -m pytest tests/integration/   # requires DATABASE_URL in .env
cd frontend && npm test      # Vitest — frontend/tests/
```

Always invoke Python tools as `python -m <tool>` (pytest, uvicorn, pip…): Windows Device Guard on the dev machine blocks the unsigned `.exe` launchers that pip generates in the venv.
