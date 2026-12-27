import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, scryptSync, timingSafeEqual, createHash } from "node:crypto";
import { readFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CITIES, METRICS, challengeForDate, challengeTiming, currentChallengeDate,
  latestResultsDate, parisToday, addDays, scorePrediction, weekDates, metricsForDate,
} from "./lib.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SESSION_DAYS = 90;

export function openDb(path) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS players (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL CHECK (kind IN ('guest','account')),
      display_name TEXT NOT NULL,
      username TEXT,
      username_lower TEXT UNIQUE,
      password_hash TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS predictions (
      player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      challenge_date TEXT NOT NULL,
      values_json TEXT NOT NULL,
      score REAL,
      detail_json TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (player_id, challenge_date)
    );
    CREATE TABLE IF NOT EXISTS leagues (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      created_by INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS league_members (
      league_id INTEGER NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
      player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      joined_at TEXT NOT NULL,
      PRIMARY KEY (league_id, player_id)
    );
    CREATE TABLE IF NOT EXISTS results (
      challenge_date TEXT PRIMARY KEY,
      city_name TEXT NOT NULL,
      metrics_json TEXT NOT NULL,
      actuals_json TEXT NOT NULL,
      source TEXT NOT NULL,
      computed_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS weather_cache (
      cache_key TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      fetched_at INTEGER NOT NULL,
      ttl_ms INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS training_rounds (
      id TEXT PRIMARY KEY,
      player_key TEXT NOT NULL,
      city_name TEXT NOT NULL,
      round_date TEXT NOT NULL,
      metrics_json TEXT NOT NULL,
      actuals_json TEXT NOT NULL,
      guesses_json TEXT,
      score REAL,
      detail_json TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS login_attempts (
      attempt_key TEXT PRIMARY KEY,
      count INTEGER NOT NULL,
      window_start INTEGER NOT NULL
    );
  `);
  return db;
}

// ---------- Utilitaires ----------
const nowIso = () => new Date().toISOString();
const sha256 = (s) => createHash("sha256").update(s).digest("hex");

function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString("base64")}$${hash.toString("base64")}`;
}
function verifyPassword(password, stored) {
  try {
    const [, N, r, p, saltB64, hashB64] = stored.split("$");
    const expected = Buffer.from(hashB64, "base64");
    const actual = scryptSync(password, Buffer.from(saltB64, "base64"), expected.length, { N: Number(N), r: Number(r), p: Number(p) });
    return timingSafeEqual(actual, expected);
  } catch { return false; }
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function sendJson(res, status, obj, extraHeaders = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extraHeaders });
  res.end(body);
}
const fail = (res, status, message, extraHeaders = {}) => sendJson(res, status, { error: message }, extraHeaders);

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 65536) throw new Error("Corps trop volumineux");
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

const cleanName = (s, max = 30) => typeof s === "string" ? s.trim().replace(/\s+/g, " ").slice(0, max) : "";
const USERNAME_RE = /^[\p{L}\p{N}_.\-]{3,20}$/u;

// ---------- Application mobile (Capacitor) ----------
// L'app native tourne sur une origine locale (capacitor://localhost sur iOS,
// https://localhost sur Android) et appelle l'API en cross-origin. Les cookies
// SameSite=Lax n'y voyagent pas : l'app s'authentifie par jeton Bearer, reçu
// dans la réponse JSON quand elle s'annonce avec l'en-tête X-Pop-Client: app.
// Le site web garde le cookie HttpOnly, inchangé.
const APP_ORIGINS = new Set([
  "capacitor://localhost",
  "ionic://localhost",
  "https://localhost",
  "http://localhost",
]);
const isAppClient = (req) => req.headers["x-pop-client"] === "app";
function bearerToken(req) {
  const auth = req.headers.authorization || "";
  return auth.startsWith("Bearer ") ? auth.slice(7).trim() : null;
}

// ---------- Limitation de débit par IP (fenêtre glissante, en mémoire) ----------
// Valeurs généreuses : un joueur normal ne doit jamais les atteindre. Elles
// bornent l'abus (quota météo, brute-force de codes de ligue, spam de comptes).
export const RATE_LIMITS = {
  training:    { limit: 30, windowMs: 3600000 },  // 30 manches / heure
  history:     { limit: 60, windowMs: 3600000 },  // 60 historiques / heure
  leaguesJoin: { limit: 20, windowMs: 15 * 60000 }, // 20 essais de code / 15 min
  guest:       { limit: 60, windowMs: 3600000 },  // 60 invités / heure
  register:    { limit: 20, windowMs: 3600000 },  // 20 inscriptions / heure
  loginIp:     { limit: 30, windowMs: 15 * 60000 }, // 30 échecs de connexion / 15 min, toutes pseudos confondus
  loginUser:   { limit: 10, windowMs: 15 * 60000 }, // 10 échecs / 15 min par IP + pseudo (existant)
};

function createRateLimiter() {
  const buckets = new Map(); // clé -> horodatages (ms) dans la fenêtre
  function sweep(now) {
    for (const [key, stamps] of buckets) {
      // La fenêtre max est 1 h : tout horodatage plus vieux est inutile.
      const kept = stamps.filter(t => now - t < 3600000);
      if (kept.length) buckets.set(key, kept); else buckets.delete(key);
    }
  }
  // Renvoie 0 si la requête est acceptée (et l'enregistre), sinon le nombre
  // de secondes à attendre avant de réessayer.
  function check(key, { limit, windowMs }) {
    const now = Date.now();
    if (buckets.size > 5000) sweep(now); // borne mémoire sous IPs variées
    const stamps = (buckets.get(key) || []).filter(t => now - t < windowMs);
    if (stamps.length >= limit) {
      buckets.set(key, stamps);
      return Math.max(1, Math.ceil((stamps[0] + windowMs - now) / 1000));
    }
    stamps.push(now);
    buckets.set(key, stamps);
    return 0;
  }
  return { check, sweep: () => sweep(Date.now()) };
}

// ---------- Météo Open-Meteo / NASA POWER ----------
async function fetchJsonWithRetry(url, fetchFn, attempts = 2) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetchFn(url, { headers: { "User-Agent": "PileOuPluie/1.0" }, signal: AbortSignal.timeout(20000) });
      if (res.status === 429) throw Object.assign(new Error("quota"), { status: 429 });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      lastErr = e;
      if (e.status === 429) break; // ne pas marteler un quota saturé
      if (i < attempts - 1) await new Promise(r => setTimeout(r, 600 * (i + 1)));
    }
  }
  throw lastErr;
}

function cacheGet(db, key) {
  const row = db.prepare("SELECT payload_json, fetched_at, ttl_ms FROM weather_cache WHERE cache_key = ?").get(key);
  if (!row) return null;
  if (Date.now() - row.fetched_at > row.ttl_ms) return null;
  return JSON.parse(row.payload_json);
}
function cacheSet(db, key, payload, ttlMs) {
  db.prepare("INSERT INTO weather_cache (cache_key, payload_json, fetched_at, ttl_ms) VALUES (?,?,?,?) ON CONFLICT(cache_key) DO UPDATE SET payload_json=excluded.payload_json, fetched_at=excluded.fetched_at, ttl_ms=excluded.ttl_ms")
    .run(key, JSON.stringify(payload), Date.now(), ttlMs);
}

// Déduplication des fetchs météo en vol + cache négatif court : N requêtes
// simultanées sur la même clé = 1 seul appel externe ; après un échec, on ne
// réessaie pas avant NEGATIVE_CACHE_MS (protège le quota Open-Meteo).
const NEGATIVE_CACHE_MS = 60000;
const inFlightByDb = new WeakMap(); // db -> Map(clé -> promesse)
const failuresByDb = new WeakMap(); // db -> Map(clé -> horodatage d'échec)
function mapFor(weak, db) {
  let m = weak.get(db);
  if (!m) { m = new Map(); weak.set(db, m); }
  return m;
}
// producer() renvoie { payload, ttlMs }.
async function cachedFetch(db, key, producer) {
  const cached = cacheGet(db, key);
  if (cached) return cached;
  const failures = mapFor(failuresByDb, db);
  const failedAt = failures.get(key);
  if (failedAt && Date.now() - failedAt < NEGATIVE_CACHE_MS) {
    throw Object.assign(new Error("Source météo temporairement indisponible"), { negativeCache: true });
  }
  const inFlight = mapFor(inFlightByDb, db);
  const pending = inFlight.get(key);
  if (pending) return pending;
  const promise = (async () => {
    try {
      const { payload, ttlMs } = await producer();
      cacheSet(db, key, payload, ttlMs);
      failures.delete(key);
      return payload;
    } catch (e) {
      failures.set(key, Date.now());
      throw e;
    } finally {
      inFlight.delete(key);
    }
  })();
  inFlight.set(key, promise);
  return promise;
}

const round1 = (v) => v == null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10;

// Métriques 0 h–20 h depuis des séries horaires Open-Meteo (heure locale Paris).
export function actualsFromHourly(hourly, ds) {
  const times = hourly?.time || [];
  const idx = [];
  for (let i = 0; i < times.length; i++) {
    if (times[i].startsWith(ds)) {
      const hour = Number(times[i].slice(11, 13));
      if (hour >= 0 && hour <= 20) idx.push({ i, hour });
    }
  }
  if (idx.length < 12) return null;
  const vals = (arr, hours) => idx.filter(x => hours(x.hour)).map(x => arr?.[x.i]).filter(v => v != null && Number.isFinite(v));
  const temps = vals(hourly.temperature_2m, () => true);
  const rain = vals(hourly.precipitation, h => h < 20);
  const gusts = vals(hourly.wind_gusts_10m, () => true);
  const hum = vals(hourly.relative_humidity_2m, () => true);
  const sun = vals(hourly.sunshine_duration, h => h < 20);
  const t15 = idx.find(x => x.hour === 15);
  return {
    temp_max: temps.length ? round1(Math.max(...temps)) : null,
    temp_min: temps.length ? round1(Math.min(...temps)) : null,
    temp_15h: t15 ? round1(hourly.temperature_2m?.[t15.i]) : null,
    rain_mm: rain.length ? round1(rain.reduce((a, b) => a + b, 0)) : null,
    gust_kmh: gusts.length ? Math.round(Math.max(...gusts)) : null,
    humidity_max: hum.length ? Math.round(Math.max(...hum)) : null,
    sunshine_h: sun.length ? round1(sun.reduce((a, b) => a + b, 0) / 3600) : null,
  };
}

const HOURLY_VARS = "temperature_2m,precipitation,wind_gusts_10m,relative_humidity_2m,sunshine_duration";

async function fetchDayActuals(db, fetchFn, city, ds, { archive }) {
  const key = `actuals:${archive ? "arch" : "fc"}:${city.name}:${ds}`;
  return cachedFetch(db, key, async () => {
    const base = archive ? "https://archive-api.open-meteo.com/v1/archive" : "https://api.open-meteo.com/v1/forecast";
    const url = `${base}?latitude=${city.lat}&longitude=${city.lon}&hourly=${HOURLY_VARS}&start_date=${ds}&end_date=${ds}&timezone=Europe%2FParis`;
    const data = await fetchJsonWithRetry(url, fetchFn);
    const actuals = actualsFromHourly(data.hourly, ds);
    if (!actuals) throw new Error("Données horaires insuffisantes");
    return { payload: actuals, ttlMs: archive ? 30 * 86400000 : 6 * 3600000 };
  });
}

async function fetchTodayWeather(db, fetchFn, city) {
  const today = parisToday();
  const key = `today:${city.name}:${today}`;
  return cachedFetch(db, key, async () => {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lon}` +
      `&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,precipitation` +
      `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,wind_gusts_10m_max,sunshine_duration` +
      `&forecast_days=1&timezone=Europe%2FParis`;
    const data = await fetchJsonWithRetry(url, fetchFn);
    const payload = {
      currentTemp: round1(data.current?.temperature_2m),
      humidity: data.current?.relative_humidity_2m ?? null,
      windKmh: round1(data.current?.wind_speed_10m),
      weatherCode: data.current?.weather_code ?? null,
      todayMax: round1(data.daily?.temperature_2m_max?.[0]),
      todayMin: round1(data.daily?.temperature_2m_min?.[0]),
      todayRainMm: round1(data.daily?.precipitation_sum?.[0]),
      todayGustKmh: data.daily?.wind_gusts_10m_max?.[0] != null ? Math.round(data.daily.wind_gusts_10m_max[0]) : null,
      todaySunshineH: data.daily?.sunshine_duration?.[0] != null ? round1(data.daily.sunshine_duration[0] / 3600) : null,
    };
    return { payload, ttlMs: 30 * 60000 };
  });
}

// Historique même jour calendaire, 1950 → année précédente.
async function fetchHistory(db, fetchFn, city, ds) {
  const [y, m, d] = ds.split("-").map(Number);
  const endYear = y - 1;
  const key = `history:${city.name}:${pad2(m)}-${pad2(d)}:${endYear}`;
  return cachedFetch(db, key, async () => {
  const mmdd = `-${pad2(m)}-${pad2(d)}`;
  // 1) Open-Meteo archive (ERA5, dès 1950)
  try {
    const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${city.lat}&longitude=${city.lon}` +
      `&start_date=1950-01-01&end_date=${endYear}-12-31&daily=temperature_2m_max,temperature_2m_min&timezone=Europe%2FParis`;
    const data = await fetchJsonWithRetry(url, fetchFn);
    const years = [];
    const times = data.daily?.time || [];
    for (let i = 0; i < times.length; i++) {
      if (times[i].endsWith(mmdd)) {
        const tmin = data.daily.temperature_2m_min?.[i];
        const tmax = data.daily.temperature_2m_max?.[i];
        if (tmin != null && tmax != null) years.push({ year: Number(times[i].slice(0, 4)), tmin: round1(tmin), tmax: round1(tmax) });
      }
    }
    if (years.length >= 30) {
      const payload = { source: "Open-Meteo (archive ERA5)", fromYear: years[0].year, toYear: years[years.length - 1].year, years };
      return { payload, ttlMs: 30 * 86400000 };
    }
    throw new Error("Historique Open-Meteo insuffisant");
  } catch (e) {
    // 2) Repli NASA POWER (dès 1981), explicitement signalé, cache court.
    const url = `https://power.larc.nasa.gov/api/temporal/daily/point?parameters=T2M_MAX,T2M_MIN&community=RE` +
      `&longitude=${city.lon}&latitude=${city.lat}&start=19810101&end=${endYear}1231&format=JSON`;
    const data = await fetchJsonWithRetry(url, fetchFn);
    const tmaxMap = data?.properties?.parameter?.T2M_MAX || {};
    const tminMap = data?.properties?.parameter?.T2M_MIN || {};
    const suffix = `${pad2(m)}${pad2(d)}`;
    const years = [];
    for (const k of Object.keys(tmaxMap)) {
      if (k.endsWith(suffix)) {
        const tmax = tmaxMap[k], tmin = tminMap[k];
        if (tmax > -900 && tmin > -900) years.push({ year: Number(k.slice(0, 4)), tmin: round1(tmin), tmax: round1(tmax) });
      }
    }
    years.sort((a, b) => a.year - b.year);
    if (!years.length) throw e;
    const payload = { source: "NASA POWER (repli, Open-Meteo indisponible)", fallback: true, fromYear: years[0].year, toYear: years[years.length - 1].year, years };
    return { payload, ttlMs: 3600000 };
  }
  });
}
const pad2 = (n) => String(n).padStart(2, "0");

// ---------- Résultats paresseux ----------
async function ensureResults(db, fetchFn, ds, now = new Date()) {
  const existing = db.prepare("SELECT * FROM results WHERE challenge_date = ?").get(ds);
  if (existing) return existing;
  if (!challengeTiming(ds, now).resultsReady) return null;
  const { city, metrics } = challengeForDate(ds);
  const archive = ds < addDays(parisToday(now), -2);
  const actuals = await fetchDayActuals(db, fetchFn, city, ds, { archive });
  db.prepare("INSERT OR IGNORE INTO results (challenge_date, city_name, metrics_json, actuals_json, source, computed_at) VALUES (?,?,?,?,?,?)")
    .run(ds, city.name, JSON.stringify(metrics), JSON.stringify(actuals), "Open-Meteo", nowIso());
  // Notation de tous les pronostics du jour.
  const preds = db.prepare("SELECT player_id, values_json FROM predictions WHERE challenge_date = ?").all(ds);
  const upd = db.prepare("UPDATE predictions SET score = ?, detail_json = ? WHERE player_id = ? AND challenge_date = ?");
  for (const p of preds) {
    const { total, detail } = scorePrediction(metrics, JSON.parse(p.values_json), actuals);
    upd.run(total, JSON.stringify(detail), p.player_id, ds);
  }
  return db.prepare("SELECT * FROM results WHERE challenge_date = ?").get(ds);
}

// ---------- Application ----------
export function createApp({ dbPath = process.env.DATABASE_PATH || join(ROOT, "data", "pileoupluie.sqlite"), fetchFn = fetch, nowFn = () => new Date(), rateLimits = {} } = {}) {
  const db = openDb(dbPath);
  const limits = { ...RATE_LIMITS, ...rateLimits };
  const limiter = createRateLimiter();

  // Purge paresseuse bornée (au plus une fois toutes les 6 h, déclenchée par
  // une requête quelconque ; aucun cron nécessaire, la machine Fly s'arrête).
  let lastPurgeAt = 0;
  function maybePurge() {
    const nowMs = Date.now();
    if (nowMs - lastPurgeAt < 6 * 3600000) return;
    lastPurgeAt = nowMs;
    try {
      db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(nowMs);
      db.prepare("DELETE FROM training_rounds WHERE created_at < ?").run(new Date(nowMs - 7 * 86400000).toISOString());
      db.prepare("DELETE FROM login_attempts WHERE window_start < ?").run(nowMs - 3600000);
      db.prepare("DELETE FROM weather_cache WHERE fetched_at + ttl_ms < ?").run(nowMs);
      limiter.sweep();
    } catch (e) { console.error("Purge impossible:", e?.message || e); }
  }

  function currentPlayer(req) {
    const token = bearerToken(req) || parseCookies(req).pop_session;
    if (!token) return null;
    const row = db.prepare(`SELECT p.* FROM sessions s JOIN players p ON p.id = s.player_id
      WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha256(token), Date.now());
    return row || null;
  }
  function startSession(res, req, playerId) {
    const token = randomBytes(32).toString("base64url");
    db.prepare("INSERT INTO sessions (token_hash, player_id, expires_at) VALUES (?,?,?)")
      .run(sha256(token), playerId, Date.now() + SESSION_DAYS * 86400000);
    const secure = req.headers["x-forwarded-proto"] === "https" || process.env.NODE_ENV === "production";
    res.setHeader("Set-Cookie", `pop_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure ? "; Secure" : ""}`);
    return token;
  }
  // Réponse d'authentification : le jeton n'est exposé en JSON qu'à l'app
  // native (qui le stocke sur l'appareil) ; le web ne voit que le cookie.
  function authPayload(req, player, token) {
    const payload = { player: publicPlayer(player) };
    if (token && isAppClient(req)) payload.sessionToken = token;
    return payload;
  }
  function publicPlayer(p) {
    return p ? { id: p.id, kind: p.kind, displayName: p.display_name, username: p.username } : null;
  }
  function mergeGuestInto(guestId, accountId) {
    if (guestId === accountId) return;
    const guestPreds = db.prepare("SELECT * FROM predictions WHERE player_id = ?").all(guestId);
    const ins = db.prepare("INSERT OR IGNORE INTO predictions (player_id, challenge_date, values_json, score, detail_json, updated_at) VALUES (?,?,?,?,?,?)");
    for (const p of guestPreds) ins.run(accountId, p.challenge_date, p.values_json, p.score, p.detail_json, p.updated_at);
    db.prepare("INSERT OR IGNORE INTO league_members (league_id, player_id, joined_at) SELECT league_id, ?, joined_at FROM league_members WHERE player_id = ?").run(accountId, guestId);
    db.prepare("UPDATE leagues SET created_by = ? WHERE created_by = ?").run(accountId, guestId);
    db.prepare("DELETE FROM players WHERE id = ?").run(guestId); // cascade : sessions, pronostics restants, appartenances
  }
  function clientIp(req) {
    if (process.env.TRUST_PROXY === "fly" && req.headers["fly-client-ip"]) return String(req.headers["fly-client-ip"]);
    return req.socket.remoteAddress || "unknown";
  }
  function rateLimited(key, { limit, windowMs }) {
    const row = db.prepare("SELECT * FROM login_attempts WHERE attempt_key = ?").get(key);
    if (!row) return false;
    if (Date.now() - row.window_start > windowMs) return false;
    return row.count >= limit;
  }
  function recordAttempt(key, { windowMs }) {
    const row = db.prepare("SELECT * FROM login_attempts WHERE attempt_key = ?").get(key);
    if (!row || Date.now() - row.window_start > windowMs) {
      db.prepare("INSERT INTO login_attempts (attempt_key, count, window_start) VALUES (?,1,?) ON CONFLICT(attempt_key) DO UPDATE SET count=1, window_start=excluded.window_start").run(key, Date.now());
    } else {
      db.prepare("UPDATE login_attempts SET count = count + 1 WHERE attempt_key = ?").run(key);
    }
  }
  // Renvoie true si la requête doit être rejetée en 429 (réponse déjà envoyée).
  function tooManyRequests(req, res, rule) {
    const retryAfter = limiter.check(`${rule}:${clientIp(req)}`, limits[rule]);
    if (!retryAfter) return false;
    fail(res, 429, "Trop de requêtes. Réessaie dans quelques minutes.", { "Retry-After": String(retryAfter) });
    return true;
  }

  function challengePayload(ds, player, now) {
    const { city, metrics } = challengeForDate(ds);
    const timing = challengeTiming(ds, now);
    let myPrediction = null;
    if (player) {
      const row = db.prepare("SELECT values_json, score, detail_json FROM predictions WHERE player_id = ? AND challenge_date = ?").get(player.id, ds);
      if (row) myPrediction = { values: JSON.parse(row.values_json), score: row.score, detail: row.detail_json ? JSON.parse(row.detail_json) : null };
    }
    return {
      date: ds,
      city: timing.revealed ? { name: city.name, region: city.region, tier: city.tier, clue: city.clue } : null,
      metrics: timing.revealed ? metrics.map(m => ({ key: m, ...METRICS[m] })) : [],
      timing, myPrediction,
    };
  }

  async function resultsPayload(ds, player, now) {
    let row = null;
    try { row = await ensureResults(db, fetchFn, ds, now); } catch { row = null; }
    const { city, metrics } = challengeForDate(ds);
    if (!row) return { date: ds, city: city.name, available: false, resultsAt: `${ds} 20:30` };
    const actuals = JSON.parse(row.actuals_json);
    let myPrediction = null;
    if (player) {
      const p = db.prepare("SELECT values_json, score, detail_json FROM predictions WHERE player_id = ? AND challenge_date = ?").get(player.id, ds);
      if (p) myPrediction = { values: JSON.parse(p.values_json), score: p.score, detail: p.detail_json ? JSON.parse(p.detail_json) : null };
    }
    const ranking = db.prepare(`SELECT p.display_name AS name, p.kind, pr.score FROM predictions pr
      JOIN players p ON p.id = pr.player_id WHERE pr.challenge_date = ? AND pr.score IS NOT NULL
      ORDER BY pr.score DESC, pr.updated_at ASC LIMIT 50`).all(ds);
    return {
      date: ds, city: row.city_name, available: true, source: row.source,
      metrics: metrics.map(m => ({ key: m, ...METRICS[m], actual: actuals[m] ?? null })),
      myPrediction, ranking,
    };
  }

  function weeklyRanking(ds, leagueId = null) {
    const dates = weekDates(ds);
    const placeholders = dates.map(() => "?").join(",");
    let sql = `SELECT p.id, p.display_name AS name, p.kind, pr.challenge_date, pr.score
      FROM predictions pr JOIN players p ON p.id = pr.player_id
      WHERE pr.challenge_date IN (${placeholders}) AND pr.score IS NOT NULL`;
    const params = [...dates];
    if (leagueId) { sql += " AND p.id IN (SELECT player_id FROM league_members WHERE league_id = ?)"; params.push(leagueId); }
    const rows = db.prepare(sql).all(...params);
    const byPlayer = new Map();
    for (const r of rows) {
      if (!byPlayer.has(r.id)) byPlayer.set(r.id, { name: r.name, kind: r.kind, scores: [] });
      byPlayer.get(r.id).scores.push(r.score);
    }
    return [...byPlayer.values()].map(p => {
      const best = [...p.scores].sort((a, b) => b - a).slice(0, 5);
      return { name: p.name, kind: p.kind, days: p.scores.length, total: Math.round(best.reduce((a, b) => a + b, 0) * 10) / 10 };
    }).sort((a, b) => b.total - a.total).slice(0, 50);
  }

  // Variantes d'URL redirigées en 301 vers l'URL canonique (SEO : pas de doublon).
  const canonicalRedirects = {
    "/index.html": "/",
    "/privacy.html": "/privacy",
    "/privacy/": "/privacy",
    "/regles.html": "/regles",
    "/regles/": "/regles",
  };

  const staticFiles = {
    "/": ["public/index.html", "text/html; charset=utf-8"],
    "/app.js": ["public/app.js", "text/javascript; charset=utf-8"],
    "/styles.css": ["public/styles.css", "text/css; charset=utf-8"],
    "/privacy": ["public/privacy.html", "text/html; charset=utf-8"],
    "/regles": ["public/regles.html", "text/html; charset=utf-8"],
    "/robots.txt": ["public/robots.txt", "text/plain; charset=utf-8"],
    "/sitemap.xml": ["public/sitemap.xml", "application/xml; charset=utf-8"],
    "/og-image.png": ["public/og-image.png", "image/png"],
    "/favicon.svg": ["public/favicon.svg", "image/svg+xml"],
    "/favicon.ico": ["public/favicon.svg", "image/svg+xml"],
    "/icon-192.png": ["public/icon-192.png", "image/png"],
    "/icon-512.png": ["public/icon-512.png", "image/png"],
    "/manifest.webmanifest": ["public/manifest.webmanifest", "application/manifest+json; charset=utf-8"],
    // Validation Google Search Console (propriété de Lucas) — ne pas supprimer.
    "/googlea75723d6a07f7cce.html": ["public/googlea75723d6a07f7cce.html", "text/html; charset=utf-8"],
  };

  const server = createServer(async (req, res) => {
    const now = nowFn();
    maybePurge();
    if (req.headers["x-forwarded-proto"] === "https" || process.env.NODE_ENV === "production") {
      res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    try {
      const url = new URL(req.url, "http://localhost");
      const path = url.pathname;

      // CORS limité aux origines locales de l'app native (aucun site tiers).
      const origin = req.headers.origin;
      if (origin && APP_ORIGINS.has(origin) && path.startsWith("/api/")) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Vary", "Origin");
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Pop-Client");
        res.setHeader("Access-Control-Max-Age", "86400");
        if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
      }

      if ((req.method === "GET" || req.method === "HEAD") && path === "/health") {
        if (req.method === "HEAD") { res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); return res.end(); }
        return sendJson(res, 200, { ok: true, app: "pileoupluie" });
      }

      if ((req.method === "GET" || req.method === "HEAD") && canonicalRedirects[path]) {
        res.writeHead(301, { Location: canonicalRedirects[path] + url.search, "Cache-Control": "public, max-age=86400" });
        return res.end();
      }

      if ((req.method === "GET" || req.method === "HEAD") && staticFiles[path]) {
        const [file, type] = staticFiles[path];
        const body = readFileSync(join(ROOT, file));
        const noCache = path === "/" || path.endsWith(".html") || path === "/robots.txt" || path === "/sitemap.xml" || path === "/manifest.webmanifest";
        res.writeHead(200, { "Content-Type": type, "Content-Length": body.length, "Cache-Control": noCache ? "no-cache" : "public, max-age=86400" });
        return res.end(req.method === "HEAD" ? undefined : body);
      }

      const player = currentPlayer(req);

      if (req.method === "GET" && path === "/api/state") {
        const ds = currentChallengeDate(now);
        const payload = challengePayload(ds, player, now);
        let todayWeather = null;
        if (payload.city) {
          try { todayWeather = await fetchTodayWeather(db, fetchFn, challengeForDate(ds).city); } catch { todayWeather = null; }
        }
        const results = await resultsPayload(latestResultsDate(now), player, now);
        return sendJson(res, 200, {
          player: publicPlayer(player),
          parisDate: parisToday(now),
          challenge: { ...payload, todayWeather },
          latestResults: results,
          source: "Données météo : Open-Meteo",
        });
      }

      if (req.method === "GET" && path === "/api/history") {
        if (tooManyRequests(req, res, "history")) return;
        const ds = url.searchParams.get("date") || currentChallengeDate(now);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(ds)) return fail(res, 400, "Date invalide");
        if (!challengeTiming(ds, now).revealed) return fail(res, 403, "Défi pas encore révélé");
        const { city } = challengeForDate(ds);
        try {
          const history = await fetchHistory(db, fetchFn, city, ds);
          return sendJson(res, 200, { city: city.name, date: ds, ...history });
        } catch (e) {
          console.error("Historique indisponible:", e?.message || e, e?.cause?.code || e?.cause?.message || "");
          return fail(res, 503, "Historique temporairement indisponible (sources météo saturées). Réessaie dans quelques minutes.");
        }
      }

      if (req.method === "POST" && path === "/api/guest") {
        if (tooManyRequests(req, res, "guest")) return;
        const body = await readBody(req);
        const name = cleanName(body.name, 30);
        if (name.length < 2) return fail(res, 400, "Choisis un prénom d'au moins 2 caractères.");
        if (player?.kind === "account") return fail(res, 400, "Tu es déjà connecté avec un compte.");
        if (player?.kind === "guest") {
          db.prepare("UPDATE players SET display_name = ? WHERE id = ?").run(name, player.id);
          return sendJson(res, 200, { player: publicPlayer(db.prepare("SELECT * FROM players WHERE id = ?").get(player.id)) });
        }
        const info = db.prepare("INSERT INTO players (kind, display_name, created_at) VALUES ('guest', ?, ?)").run(name, nowIso());
        const token = startSession(res, req, Number(info.lastInsertRowid));
        return sendJson(res, 201, authPayload(req, db.prepare("SELECT * FROM players WHERE id = ?").get(Number(info.lastInsertRowid)), token));
      }

      if (req.method === "POST" && path === "/api/register") {
        if (tooManyRequests(req, res, "register")) return;
        const body = await readBody(req);
        const username = cleanName(body.username, 20);
        const password = typeof body.password === "string" ? body.password : "";
        if (!USERNAME_RE.test(username)) return fail(res, 400, "Pseudo : 3 à 20 caractères (lettres, chiffres, _ . -).");
        if (password.length < 8 || password.length > 128) return fail(res, 400, "Mot de passe : 8 caractères minimum.");
        if (player?.kind === "account") return fail(res, 400, "Tu es déjà connecté avec un compte.");
        const lower = username.toLowerCase();
        if (db.prepare("SELECT id FROM players WHERE username_lower = ?").get(lower)) return fail(res, 409, "Ce pseudo est déjà pris.");
        const hash = hashPassword(password);
        let playerId;
        let token = null;
        if (player?.kind === "guest") {
          // Le profil invité devient le compte : pronostics et ligues conservés,
          // la session en cours (cookie ou jeton app) reste valable.
          db.prepare("UPDATE players SET kind='account', display_name=?, username=?, username_lower=?, password_hash=? WHERE id=?")
            .run(username, username, lower, hash, player.id);
          playerId = player.id;
        } else {
          const info = db.prepare("INSERT INTO players (kind, display_name, username, username_lower, password_hash, created_at) VALUES ('account',?,?,?,?,?)")
            .run(username, username, lower, hash, nowIso());
          playerId = Number(info.lastInsertRowid);
          token = startSession(res, req, playerId);
        }
        return sendJson(res, 201, authPayload(req, db.prepare("SELECT * FROM players WHERE id = ?").get(playerId), token));
      }

      if (req.method === "POST" && path === "/api/login") {
        const body = await readBody(req);
        const username = cleanName(body.username, 20);
        const password = typeof body.password === "string" ? body.password : "";
        const ip = clientIp(req);
        const key = `${ip}|${username.toLowerCase()}`;
        const ipKey = `ip:${ip}`;
        if (rateLimited(key, limits.loginUser) || rateLimited(ipKey, limits.loginIp)) {
          return fail(res, 429, "Trop de tentatives. Réessaie dans 15 minutes.", { "Retry-After": "900" });
        }
        const account = db.prepare("SELECT * FROM players WHERE username_lower = ? AND kind = 'account'").get(username.toLowerCase());
        if (!account || !verifyPassword(password, account.password_hash)) {
          recordAttempt(key, limits.loginUser);
          recordAttempt(ipKey, limits.loginIp);
          return fail(res, 401, "Pseudo ou mot de passe incorrect.");
        }
        if (player?.kind === "guest") mergeGuestInto(player.id, account.id);
        const token = startSession(res, req, account.id);
        return sendJson(res, 200, authPayload(req, account, token));
      }

      if (req.method === "POST" && path === "/api/logout") {
        const token = bearerToken(req) || parseCookies(req).pop_session;
        if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
        res.setHeader("Set-Cookie", "pop_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
        return sendJson(res, 200, { ok: true });
      }

      // Suppression du compte ou du profil invité, depuis l'app ou le site
      // (exigée par l'App Store 5.1.1(v) et Google Play dès qu'un compte
      // peut être créé). Cascade SQL : sessions, pronostics, appartenances
      // et ligues créées par le joueur sont supprimés avec lui.
      if (req.method === "DELETE" && path === "/api/account") {
        if (!player) return fail(res, 401, "Connecte-toi d'abord.");
        const body = await readBody(req);
        if (player.kind === "account") {
          const password = typeof body.password === "string" ? body.password : "";
          if (!verifyPassword(password, player.password_hash)) {
            return fail(res, 401, "Mot de passe incorrect.");
          }
        }
        db.prepare("DELETE FROM players WHERE id = ?").run(player.id);
        res.setHeader("Set-Cookie", "pop_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
        return sendJson(res, 200, { ok: true, deleted: true });
      }

      if (req.method === "POST" && path === "/api/prediction") {
        if (!player) return fail(res, 401, "Choisis d'abord un prénom ou connecte-toi.");
        const body = await readBody(req);
        const ds = typeof body.date === "string" ? body.date : "";
        if (!/^\d{4}-\d{2}-\d{2}$/.test(ds)) return fail(res, 400, "Date invalide.");
        const timing = challengeTiming(ds, now);
        if (!timing.open) return fail(res, 403, "Les pronostics pour ce défi sont fermés (ouverts de 20 h 30 à 23 h la veille).");
        const { metrics } = challengeForDate(ds);
        const values = {};
        for (const m of metrics) {
          const v = Number(body.values?.[m]);
          if (!Number.isFinite(v) || v < METRICS[m].min || v > METRICS[m].max) {
            return fail(res, 400, `Valeur invalide pour ${METRICS[m].label} (${METRICS[m].min} à ${METRICS[m].max} ${METRICS[m].unit}).`);
          }
          values[m] = Math.round(v * 10) / 10;
        }
        db.prepare(`INSERT INTO predictions (player_id, challenge_date, values_json, updated_at) VALUES (?,?,?,?)
          ON CONFLICT(player_id, challenge_date) DO UPDATE SET values_json=excluded.values_json, updated_at=excluded.updated_at`)
          .run(player.id, ds, JSON.stringify(values), nowIso());
        return sendJson(res, 200, { ok: true, date: ds, values });
      }

      if (req.method === "GET" && path === "/api/leagues") {
        if (!player) return sendJson(res, 200, { leagues: [] });
        const rows = db.prepare(`SELECT l.id, l.code, l.name, l.created_by,
          (SELECT COUNT(*) FROM league_members WHERE league_id = l.id) AS members
          FROM leagues l JOIN league_members lm ON lm.league_id = l.id WHERE lm.player_id = ? ORDER BY l.name`).all(player.id);
        const ds = latestResultsDate(now);
        try { await ensureResults(db, fetchFn, ds, now); } catch { /* classement vide si météo indisponible */ }
        const leagues = rows.map(l => ({
          id: l.id, code: l.code, name: l.name, members: l.members, isCreator: l.created_by === player.id,
          daily: db.prepare(`SELECT p.display_name AS name, p.kind, pr.score FROM predictions pr JOIN players p ON p.id = pr.player_id
            WHERE pr.challenge_date = ? AND pr.score IS NOT NULL AND p.id IN (SELECT player_id FROM league_members WHERE league_id = ?)
            ORDER BY pr.score DESC LIMIT 50`).all(ds, l.id),
          weekly: weeklyRanking(ds, l.id),
        }));
        return sendJson(res, 200, { leagues, resultsDate: ds });
      }

      if (req.method === "POST" && path === "/api/leagues") {
        if (!player) return fail(res, 401, "Choisis d'abord un prénom ou connecte-toi.");
        const body = await readBody(req);
        const name = cleanName(body.name, 40);
        if (name.length < 2) return fail(res, 400, "Donne un nom à ta ligue (2 caractères minimum).");
        const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
        let code;
        do { code = Array.from(randomBytes(6)).map(b => alphabet[b % alphabet.length]).join(""); }
        while (db.prepare("SELECT id FROM leagues WHERE code = ?").get(code));
        const info = db.prepare("INSERT INTO leagues (code, name, created_by, created_at) VALUES (?,?,?,?)").run(code, name, player.id, nowIso());
        db.prepare("INSERT INTO league_members (league_id, player_id, joined_at) VALUES (?,?,?)").run(Number(info.lastInsertRowid), player.id, nowIso());
        return sendJson(res, 201, { league: { id: Number(info.lastInsertRowid), code, name } });
      }

      if (req.method === "POST" && path === "/api/leagues/join") {
        if (tooManyRequests(req, res, "leaguesJoin")) return;
        if (!player) return fail(res, 401, "Choisis d'abord un prénom ou connecte-toi.");
        const body = await readBody(req);
        const code = cleanName(body.code, 10).toUpperCase();
        const league = db.prepare("SELECT * FROM leagues WHERE code = ?").get(code);
        if (!league) return fail(res, 404, "Aucune ligue avec ce code.");
        db.prepare("INSERT OR IGNORE INTO league_members (league_id, player_id, joined_at) VALUES (?,?,?)").run(league.id, player.id, nowIso());
        return sendJson(res, 200, { league: { id: league.id, code: league.code, name: league.name } });
      }

      if (req.method === "GET" && path === "/api/rankings") {
        const ds = latestResultsDate(now);
        try { await ensureResults(db, fetchFn, ds, now); } catch { /* idem */ }
        const daily = db.prepare(`SELECT p.display_name AS name, p.kind, pr.score FROM predictions pr JOIN players p ON p.id = pr.player_id
          WHERE pr.challenge_date = ? AND pr.score IS NOT NULL ORDER BY pr.score DESC, pr.updated_at ASC LIMIT 50`).all(ds);
        return sendJson(res, 200, { resultsDate: ds, daily, weekly: weeklyRanking(ds) });
      }

      if (req.method === "POST" && path === "/api/training") {
        if (tooManyRequests(req, res, "training")) return;
        const playerKey = player ? `p${player.id}` : `anon:${clientIp(req)}`;
        const city = CITIES[Math.floor(Math.random() * CITIES.length)];
        const daysAgo = 30 + Math.floor(Math.random() * 700);
        const ds = addDays(parisToday(now), -daysAgo);
        const metrics = metricsForDate(ds, city);
        let actuals;
        try { actuals = await fetchDayActuals(db, fetchFn, city, ds, { archive: true }); }
        catch { return fail(res, 503, "Entraînement temporairement indisponible (source météo saturée). Réessaie dans quelques minutes."); }
        const id = randomBytes(12).toString("base64url");
        db.prepare("INSERT INTO training_rounds (id, player_key, city_name, round_date, metrics_json, actuals_json, created_at) VALUES (?,?,?,?,?,?,?)")
          .run(id, playerKey, city.name, ds, JSON.stringify(metrics), JSON.stringify(actuals), nowIso());
        return sendJson(res, 201, {
          id, date: ds,
          city: { name: city.name, region: city.region, tier: city.tier, clue: city.clue },
          metrics: metrics.map(m => ({ key: m, ...METRICS[m] })),
        });
      }

      const trainingGuess = path.match(/^\/api\/training\/([\w-]+)\/guess$/);
      if (req.method === "POST" && trainingGuess) {
        const round = db.prepare("SELECT * FROM training_rounds WHERE id = ?").get(trainingGuess[1]);
        if (!round) return fail(res, 404, "Manche d'entraînement introuvable.");
        if (round.guesses_json) return fail(res, 409, "Cette manche est déjà jouée.");
        const body = await readBody(req);
        const metrics = JSON.parse(round.metrics_json);
        const values = {};
        for (const m of metrics) {
          const v = Number(body.values?.[m]);
          if (!Number.isFinite(v) || v < METRICS[m].min || v > METRICS[m].max) return fail(res, 400, `Valeur invalide pour ${METRICS[m].label}.`);
          values[m] = Math.round(v * 10) / 10;
        }
        const actuals = JSON.parse(round.actuals_json);
        const { total, detail } = scorePrediction(metrics, values, actuals);
        db.prepare("UPDATE training_rounds SET guesses_json=?, score=?, detail_json=? WHERE id=?")
          .run(JSON.stringify(values), total, JSON.stringify(detail), round.id);
        return sendJson(res, 200, {
          score: total,
          metrics: metrics.map(m => ({ key: m, ...METRICS[m], actual: actuals[m] ?? null, guess: values[m], points: detail.find(d => d.metric === m)?.points ?? 0 })),
        });
      }

      // 404 lisible pour les pages, JSON pour l'API.
      if ((req.method === "GET" || req.method === "HEAD") && !path.startsWith("/api/")) {
        const body = `<!DOCTYPE html>\n<html lang="fr">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>Page introuvable — PileOuPluie</title>\n<meta name="robots" content="noindex">\n<link rel="icon" href="/favicon.svg" type="image/svg+xml">\n<link rel="stylesheet" href="/styles.css?v=fibo1">\n</head>\n<body>\n<main>\n<div class="card doc-hero"><span class="level-badge">Erreur 404</span><h1 class="city-name">Page introuvable</h1></div>\n<div class="card doc-card">\n<p>Cette page n'existe pas ou a déménagé.</p>\n<p><a href="/">← Retour au jeu</a> · <a href="/regles">Règles du jeu</a> · <a href="/privacy">Confidentialité</a></p>\n</div>\n</main>\n</body>\n</html>\n`;
        res.writeHead(404, { "Content-Type": "text/html; charset=utf-8", "Content-Length": Buffer.byteLength(body), "Cache-Control": "no-cache" });
        return res.end(req.method === "HEAD" ? undefined : body);
      }
      return fail(res, 404, "Introuvable.");
    } catch (e) {
      if (e instanceof SyntaxError) return fail(res, 400, "Requête invalide.");
      console.error(e);
      return fail(res, 500, "Erreur interne.");
    }
  });

  return { server, db };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8787);
  const { server } = createApp();
  server.listen(port, process.env.HOST || "0.0.0.0", () => console.log(`PileOuPluie en écoute sur le port ${port}`));
}
