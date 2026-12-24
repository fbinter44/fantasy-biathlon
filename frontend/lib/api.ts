const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

// Un 401 ne veut dire "session expirée" que si la requête portait déjà un
// token (Authorization) — un 401 sur /auth/login (mauvais mot de passe) ne
// doit surtout pas être traité comme une déconnexion.
function hadAuthHeader(headers?: HeadersInit): boolean {
  if (!headers) return false;
  if (headers instanceof Headers) return headers.has("Authorization");
  if (Array.isArray(headers)) return headers.some(([k]) => k.toLowerCase() === "authorization");
  return "Authorization" in headers;
}

function clearSessionAndRedirect() {
  try {
    localStorage.removeItem("auth");
    localStorage.removeItem("currentLeague");
    localStorage.removeItem("hasPronos");
  } catch {
    // localStorage indisponible (navigation privée, etc.) — pas bloquant
  }
  if (typeof window !== "undefined" && window.location.pathname !== "/login") {
    // Navigation complète plutôt que le routeur Next.js : `request()` n'est
    // pas un composant React, et un rechargement garantit un état propre
    // (AuthContext relit un localStorage déjà nettoyé).
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- rechargement complet voulu, cf. ci-dessus
    window.location.href = "/login";
  }
}

// Erreur API portant le statut HTTP — permet de distinguer certains cas
// (ex. 403 sur /auth/login = compte pas encore activé).
export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, options);

  if (res.status === 401 && hadAuthHeader(options?.headers)) {
    clearSessionAndRedirect();
    throw new Error("Session expirée — merci de te reconnecter.");
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    // Pydantic validation errors (422) retournent detail sous forme de tableau
    if (Array.isArray(err.detail)) {
      const msg = err.detail.map((e: { msg: string }) => e.msg).join(", ");
      throw new ApiError(msg, res.status);
    }
    throw new ApiError(err.detail ?? `Erreur ${res.status}`, res.status);
  }
  if (res.status === 204 || res.headers.get("content-length") === "0") {
    return undefined as T;
  }
  return res.json();
}

// --- Cache mémoire des lectures (GET) ---
//
// Sans cache, chaque changement de page rechargeait tout (dont la liste des
// biathlètes, ~300 Ko). Ici une réponse est réutilisée pendant `ttlMs`, et deux
// appels identiques simultanés (ex. bandeau + notifications) n'en font qu'un.
// Le cache vit dans l'onglet : un rechargement de la page (F5) le vide.
// Les écritures (pronos, ski clubs…) invalident les lectures qu'elles touchent.

const SECOND = 1000;
const MINUTE = 60 * SECOND;

const responseCache = new Map<string, { path: string; expires: number; promise: Promise<unknown> }>();

function cachedRequest<T>(path: string, ttlMs: number, options?: RequestInit): Promise<T> {
  // Clé par utilisateur (token) : jamais les données d'un autre compte
  const auth = (options?.headers as Record<string, string> | undefined)?.Authorization ?? "";
  const key = `${auth}|${path}`;
  const now = Date.now();
  const hit = responseCache.get(key);
  if (hit && hit.expires > now) return hit.promise as Promise<T>;

  const promise = request<T>(path, options);
  responseCache.set(key, { path, expires: now + ttlMs, promise });
  // Une erreur n'est pas gardée en cache : le prochain appel réessaie
  promise.catch(() => {
    if (responseCache.get(key)?.promise === promise) responseCache.delete(key);
  });
  return promise;
}

/** Oublie les réponses dont le chemin commence par l'un des préfixes (tout, sans argument). */
export function invalidateApiCache(...prefixes: string[]) {
  for (const [key, entry] of responseCache) {
    if (prefixes.length === 0 || prefixes.some((p) => entry.path.startsWith(p))) {
      responseCache.delete(key);
    }
  }
}

/** Appelle `fn` puis, si elle réussit, invalide les lectures concernées. */
async function thenInvalidate<T>(fn: Promise<T>, ...prefixes: string[]): Promise<T> {
  const result = await fn;
  invalidateApiCache(...prefixes);
  return result;
}

function authHeaders(token: string) {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  };
}

// --- Types ---

export interface TokenResponse {
  access_token: string;
  token_type: string;
  user_id: string;
  username: string;
}

export interface UserPublic {
  user_id: string;
  username: string;
  email: string;
}

export interface PlayerPoints {
  user_id: string;
  username: string;
  total_points: number;
  men_points: number;
  women_points: number;
  globe_points: number;
  race_points: number;
  rank: number;
}

export interface AthleteStanding {
  rank: number;
  ibu_id: string;
  name: string;
  nation: string;
  flag: string;
  points: number;
}

export interface DisciplineStandings {
  discipline: string;
  discipline_display: string;
  athletes: AthleteStanding[];
}

export interface StandingsResponse {
  gender: string;
  season_code: string;
  disciplines: DisciplineStandings[];
}

// --- Auth ---

export const auth = {
  login: (identifier: string, password: string) =>
    request<TokenResponse>("/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier, password }),
    }),

  register: (username: string, email: string, password: string) =>
    request<UserPublic>("/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, email, password }),
    }),

  verifyEmail: (token: string) =>
    request<TokenResponse>("/auth/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    }),

  resendVerification: (identifier: string) =>
    request<{ detail: string }>("/auth/resend-verification", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier }),
    }),

  me: (token: string) =>
    request<UserPublic>("/auth/me", { headers: authHeaders(token) }),

  // Le pseudo apparaît partout (classements, membres, pronos du club…)
  updateUsername: (new_username: string, token: string) =>
    thenInvalidate(request<UserPublic>("/auth/me/username", {
      method: "PATCH",
      headers: authHeaders(token),
      body: JSON.stringify({ new_username }),
    })),

  updatePassword: (old_password: string, new_password: string, token: string) =>
    request<{ detail: string }>("/auth/me/password", {
      method: "PATCH",
      headers: authHeaders(token),
      body: JSON.stringify({ old_password, new_password }),
    }),

  feedback: (feedback_type: string, subject: string, message: string, token: string) =>
    request<{ detail: string }>("/auth/feedback", {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify({ feedback_type, subject, message }),
    }),

  resetRequest: (email: string) =>
    request<{ detail: string }>("/auth/reset-request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    }),

  resetPassword: (email: string, code: string, new_password: string) =>
    request<{ detail: string }>("/auth/reset-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, code, new_password }),
    }),
};

// --- Athletes ---

export interface AthleteResponse {
  ibu_id: string;
  family_name: string;
  given_name: string;
  nation: string;
  flag: string;
  gender: string;
  label: string;
  is_active: boolean;
}

export const athletes = {
  list: async (gender?: "M" | "W", season?: string): Promise<AthleteResponse[]> => {
    if (!gender) {
      // Liste complète = listes H + F, qui sont déjà en cache si on est passé
      // par Mes Pronos (au lieu de retélécharger ~300 Ko de plus). Ordre : H
      // puis F, chacune dans l'ordre de priorité — les pages qui l'utilisent la
      // filtrent par genre ou y cherchent un nom, cet ordre leur convient.
      const [men, women] = await Promise.all([athletes.list("M", season), athletes.list("W", season)]);
      return [...men, ...women];
    }
    const params = new URLSearchParams({ gender });
    if (season) params.set("season", season);
    // Liste quasi statique (recalculée côté serveur une fois par jour) et lourde
    return cachedRequest<AthleteResponse[]>(`/athletes?${params}`, 30 * MINUTE);
  },
};

// --- Pronostics ---

export interface Top5 {
  p1: string; p2: string; p3: string; p4: string; p5: string;
}

export interface GlobeWinners {
  sprint_h: string; sprint_f: string;
  pursuit_h: string; pursuit_f: string;
  individual_h: string; individual_f: string;
  mass_start_h: string; mass_start_f: string;
}

export interface PronosticsResponse {
  user_id: string;
  username: string;
  top5_h: Top5;
  top5_f: Top5;
  globes: GlobeWinners;
}

export const pronostics = {
  me: (token: string, season?: string) =>
    request<PronosticsResponse>(`/pronostics/me${season ? `?season=${season}` : ""}`, { headers: authHeaders(token) }),

  all: (token: string, season?: string) =>
    request<PronosticsResponse[]>(`/pronostics${season ? `?season=${season}` : ""}`, { headers: authHeaders(token) }),

  update: (body: { top5_h?: Top5; top5_f?: Top5; globes?: GlobeWinners }, token: string, season?: string) =>
    thenInvalidate(
      request<PronosticsResponse>(`/pronostics/me${season ? `?season=${season}` : ""}`, {
        method: "PUT",
        headers: authHeaders(token),
        body: JSON.stringify(body),
      }),
      "/classement", "/score",
    ),
};

// --- Leagues ---

export interface LeagueListItem {
  league_id: string;
  name: string;
  member_count: number;
  is_owner: boolean;
}

export interface LeagueMember {
  user_id: string;
  username: string;
}

export interface LeagueResponse {
  league_id: string;
  name: string;
  owner_id: string;
  invite_code: string;
  members: LeagueMember[];
}

// Lectures dont le contenu dépend de la composition des ski clubs
const LEAGUE_DEPENDENT_PATHS = ["/leagues", "/classement", "/score"];

export const leagues = {
  // Le menu (Header) relisait /leagues à chaque changement de page : servi
  // depuis le cache, et invalidé dès qu'on crée / rejoint / quitte un club.
  mine: (token: string) =>
    cachedRequest<LeagueListItem[]>("/leagues", 5 * MINUTE, { headers: authHeaders(token) }),

  get: (league_id: string, token: string) =>
    cachedRequest<LeagueResponse>(`/leagues/${league_id}`, 5 * MINUTE, { headers: authHeaders(token) }),

  /** Toutes mes ligues avec leurs membres, en un seul appel. */
  mineDetails: (token: string) =>
    cachedRequest<LeagueResponse[]>("/leagues/details", 5 * MINUTE, { headers: authHeaders(token) }),

  create: (name: string, token: string) =>
    thenInvalidate(
      request<LeagueResponse>("/leagues", {
        method: "POST",
        headers: authHeaders(token),
        body: JSON.stringify({ name }),
      }),
      ...LEAGUE_DEPENDENT_PATHS,
    ),

  join: (invite_code: string, token: string) =>
    thenInvalidate(
      request<LeagueResponse>("/leagues/join", {
        method: "POST",
        headers: authHeaders(token),
        body: JSON.stringify({ invite_code }),
      }),
      ...LEAGUE_DEPENDENT_PATHS,
    ),

  delete: (league_id: string, token: string) =>
    thenInvalidate(
      request<void>(`/leagues/${league_id}`, {
        method: "DELETE",
        headers: authHeaders(token),
      }),
      ...LEAGUE_DEPENDENT_PATHS,
    ),

  leave: (league_id: string, token: string) =>
    thenInvalidate(
      request<void>(`/leagues/${league_id}/leave`, {
        method: "DELETE",
        headers: authHeaders(token),
      }),
      ...LEAGUE_DEPENDENT_PATHS,
    ),
};

// --- Score breakdown ---

export interface AthleteScoreDetail {
  predicted_rank: number;
  ibu_id: string;
  name: string;
  nation: string;
  actual_rank: number | null;
  points: number;
  exact_rank_bonus: boolean;
}

export interface GlobeScoreDetail {
  discipline: string;
  discipline_display: string;
  gender: string;
  predicted_ibu_id: string;
  predicted_name: string;
  actual_leader_ibu_id: string | null;
  actual_leader_name: string | null;
  points: number;
  correct: boolean;
  // Place et points IBU du prono dans la discipline (null : pas encore de
  // points), et points du leader. Absents d'un backend pas encore à jour.
  predicted_rank?: number | null;
  predicted_points?: number | null;
  leader_points?: number | null;
}

export interface RaceScoreDetail {
  race_id: string;
  location: string;
  discipline_display: string;
  gender: string;
  date: string;
  predicted_ibu_id: string;
  predicted_name: string;
  winner_ibu_id: string | null;
  winner_name: string | null;
  points: number;
  correct: boolean;
  status: RaceStatus;   // "provisoire" → points pas encore définitifs
}

export interface ScoreBreakdown {
  user_id: string;
  username: string;
  total_points: number;
  men_points: number;
  women_points: number;
  globe_points: number;
  race_points: number;
  men_athletes: AthleteScoreDetail[];
  women_athletes: AthleteScoreDetail[];
  globes: GlobeScoreDetail[];
  races: RaceScoreDetail[];
  season_started: boolean;
}

export const score = {
  get: (user_id: string, token: string, season?: string) =>
    cachedRequest<ScoreBreakdown>(`/score/${user_id}${season ? `?season=${season}` : ""}`, 2 * MINUTE, { headers: authHeaders(token) }),
};

// --- Classement ---

export interface VenueEvolution {
  index: number;
  name: string;
  start_date: string;
  end_date: string;
  players: PlayerPoints[];
}

export const classement = {
  // 2 min : assez court pour suivre les résultats un jour de course
  global: (season?: string) =>
    cachedRequest<PlayerPoints[]>(`/classement${season ? `?season=${season}` : ""}`, 2 * MINUTE),

  league: (league_id: string, token: string, season?: string) =>
    cachedRequest<PlayerPoints[]>(`/classement/league/${league_id}${season ? `?season=${season}` : ""}`, 2 * MINUTE, {
      headers: authHeaders(token),
    }),

  evolution: (season?: string) =>
    cachedRequest<VenueEvolution[]>(`/classement/evolution${season ? `?season=${season}` : ""}`, 2 * MINUTE),
};

// --- Notifications push ---

export interface NotificationPrefs {
  race_reminder: boolean;   // course dans 1 h et pas de prono
  race_start: boolean;      // départ d'une course pronostiquée
  results: boolean;         // résultats officiels
  weekend_recap: boolean;   // récap du week-end des ski clubs
  season_deadline: boolean; // date limite des pronos saison
}

export interface NotificationSettings {
  vapid_public_key: string; // vide = notifications pas configurées sur le serveur
  prefs: NotificationPrefs;
}

export interface PushSubscriptionBody {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export const notifications = {
  settings: (token: string) =>
    request<NotificationSettings>("/notifications", { headers: authHeaders(token) }),

  updatePrefs: (prefs: NotificationPrefs, token: string) =>
    request<NotificationPrefs>("/notifications/prefs", {
      method: "PUT",
      headers: authHeaders(token),
      body: JSON.stringify(prefs),
    }),

  subscribe: (body: PushSubscriptionBody, token: string) =>
    request<void>("/notifications/subscription", {
      method: "PUT",
      headers: authHeaders(token),
      body: JSON.stringify(body),
    }),

  unsubscribe: (endpoint: string, token: string) =>
    request<void>("/notifications/subscription", {
      method: "DELETE",
      headers: authHeaders(token),
      body: JSON.stringify({ endpoint }),
    }),

  test: (token: string) =>
    request<{ sent: number }>("/notifications/test", { method: "POST", headers: authHeaders(token) }),
};

// --- Calendrier & Résultats ---

// a_venir → en_cours (en direct) → provisoire (résultats publiés, pas encore
// officiels) → terminee (OFFICIAL)
export type RaceStatus = "a_venir" | "en_cours" | "provisoire" | "terminee";

export interface RaceInfo {
  race_id: string;
  short_desc: string;
  discipline: string;
  discipline_display: string;
  gender: string;       // "Men" | "Women"
  start_time: string;   // ISO 8601
  is_past: boolean;
  status: RaceStatus;
  winner_ibu_id: string | null; // résultats provisoires ou officiels publiés, sinon null
}

export interface LiveRace {
  race_id: string;
  discipline_display: string;
  gender: string;               // "Men" | "Women"
  location: string;
  start_time: string;           // ISO 8601
  my_pick_name: string | null;  // null = pas de prono
}

export interface RecentResult {
  race_id: string;
  discipline_display: string;
  gender: string;               // "Men" | "Women"
  location: string;
  winner_name: string | null;
  my_pick_name: string | null;  // null = pas de prono
  my_points: number | null;     // 10 / 0, null si pas de prono
}

export interface DataStatus {
  live: LiveRace[];
  recent_results: RecentResult[]; // courses homologuées (OFFICIAL) depuis moins de 24h
  live_races: number;
  provisional_races: number;
  standings_pending: boolean; // classements IBU (points saison) pas encore à jour de la dernière course
}

export interface VenueInfo {
  event_id: string;
  location: string;
  start_date: string;
  end_date: string;
  races: RaceInfo[];
}

export interface RaceResult {
  rank: number;
  name: string;
  ibu_id: string;
  nation: string;
  flag: string;
  points: number;
  // Formats IBU, absents si non communiqués
  total_time?: string | null;     // "32:15.3"
  behind?: string | null;         // "+10.7" ("0.0" pour le vainqueur)
  shootings?: string | null;      // fautes par tir : "0+0+1+0"
  shooting_total?: string | null; // total des fautes : "1"
}

export const calendar = {
  venues: (token: string, season?: string) =>
    cachedRequest<VenueInfo[]>(`/calendar${season ? `?season=${season}` : ""}`, 2 * MINUTE, { headers: authHeaders(token) }),

  results: (race_id: string, token: string, season?: string) =>
    cachedRequest<RaceResult[]>(`/calendar/${race_id}/results${season ? `?season=${season}` : ""}`, 2 * MINUTE, { headers: authHeaders(token) }),

  // Court (1 min) : sert surtout à fusionner les appels simultanés du bandeau
  // d'état et des notifications de course, sans retarder le direct.
  status: (token: string, season?: string) =>
    cachedRequest<DataStatus>(`/calendar/status${season ? `?season=${season}` : ""}`, MINUTE, { headers: authHeaders(token) }),
};

// --- Race pronostics ---

export interface RacePronosticsResponse {
  pronos: Record<string, string>; // {race_id: ibu_id}
}

export interface LeagueRacePick {
  user_id: string;
  username: string;
  ibu_id: string;
  name: string;
  nation: string;
}

export type LeagueRaceStatus = RaceStatus;

export interface LeagueRacePronostics {
  race_id: string;
  discipline_display: string;
  gender: string;               // "Men" | "Women"
  start_time: string;           // ISO 8601
  status: LeagueRaceStatus;
  winner_ibu_id: string | null; // null tant que les résultats ne sont pas publiés
  winner_name: string | null;
  picks: LeagueRacePick[];      // toujours vide pour une course à venir
}

export interface LeagueVenuePronostics {
  event_id: string;
  location: string;
  start_date: string;
  end_date: string;
  races: LeagueRacePronostics[];
}

export interface LeagueRacePronosticsResponse {
  nb_members: number;
  venues: LeagueVenuePronostics[]; // ordre chronologique, comme le calendrier
}

export const racePronostics = {
  get: (token: string, season?: string) =>
    request<RacePronosticsResponse>(`/race-pronostics${season ? `?season=${season}` : ""}`, { headers: authHeaders(token) }),

  league: (league_id: string, token: string, season?: string) =>
    request<LeagueRacePronosticsResponse>(`/race-pronostics/league/${league_id}${season ? `?season=${season}` : ""}`, { headers: authHeaders(token) }),

  // Le prono course apparaît dans le statut (bandeau "ton prono") et les scores
  set: (race_id: string, ibu_id: string, token: string, season?: string) =>
    thenInvalidate(
      request<RacePronosticsResponse>(`/race-pronostics/${race_id}${season ? `?season=${season}` : ""}`, {
        method: "PUT",
        headers: authHeaders(token),
        body: JSON.stringify({ ibu_id }),
      }),
      "/calendar/status", "/classement", "/score",
    ),

  remove: (race_id: string, token: string, season?: string) =>
    thenInvalidate(
      request<void>(`/race-pronostics/${race_id}${season ? `?season=${season}` : ""}`, {
        method: "DELETE",
        headers: authHeaders(token),
      }),
      "/calendar/status", "/classement", "/score",
    ),
};

// --- Standings IBU ---

export interface SeasonProgress {
  discipline: string;
  races_done: number;
  races_total: number;
}

export const standings = {
  get: (gender: "Men" | "Women", season?: string) =>
    cachedRequest<StandingsResponse>(`/standings/${gender}${season ? `?season=${season}` : ""}`, 5 * MINUTE),

  progress: (gender: "Men" | "Women", season?: string) =>
    cachedRequest<SeasonProgress[]>(`/standings/${gender}/progress${season ? `?season=${season}` : ""}`, 5 * MINUTE),
};
