import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server/index.mjs";

// Derrière Fly, l'IP client vient de l'en-tête fly-client-ip (TRUST_PROXY=fly
// dans fly.toml) : on l'utilise ici pour simuler des IPs distinctes.
process.env.TRUST_PROXY = "fly";

const now = new Date("2026-12-26T13:30:00Z"); // 14 h 30 Paris, défi du 27 ouvert

function hourlyPayload(ds) {
  const time = Array.from({ length: 24 }, (_, h) => `${ds}T${String(h).padStart(2, "0")}:00`);
  return { hourly: {
    time,
    temperature_2m: time.map((_, h) => 2 + h * 0.4),
    precipitation: time.map(() => 0.1),
    wind_gusts_10m: time.map((_, h) => 20 + h),
    relative_humidity_2m: time.map(() => 85),
    sunshine_duration: time.map(() => 900),
  } };
}
const okFetch = async (url) => {
  const u = new URL(url);
  if (u.searchParams.get("current")) {
    return { ok: true, status: 200, json: async () => ({
      current: { temperature_2m: 7.2, relative_humidity_2m: 81, weather_code: 3, wind_speed_10m: 12.4, precipitation: 0 },
      daily: { temperature_2m_max: [9.1], temperature_2m_min: [3.4], precipitation_sum: [0.2], wind_gusts_10m_max: [38], sunshine_duration: [7200] },
    }) };
  }
  return { ok: true, status: 200, json: async () => hourlyPayload(u.searchParams.get("start_date")) };
};

async function startApp(opts = {}) {
  const { server, db } = createApp({ dbPath: ":memory:", fetchFn: okFetch, nowFn: () => now, ...opts });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = "";
  const call = async (path, { method = "GET", body, ip = "203.0.113.1", headers = {} } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { "Content-Type": "application/json", "fly-client-ip": ip, ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    return { status: res.status, data: await res.json().catch(() => ({})), headers: res.headers };
  };
  return { server, db, call, base };
}

test("rate limiting : entraînement, historique, invité, inscription, jonction de ligue bornés par IP", async () => {
  const small = { limit: 3, windowMs: 60000 };
  const { server, call } = await startApp({ rateLimits: {
    training: small, history: small, guest: small, register: small, leaguesJoin: small,
  } });
  try {
    // Entraînement : 3 OK, 4e en 429 avec Retry-After, autre IP non bloquée.
    for (let i = 0; i < 3; i++) assert.equal((await call("/api/training", { method: "POST", body: {} })).status, 201);
    let r = await call("/api/training", { method: "POST", body: {} });
    assert.equal(r.status, 429);
    assert.ok(Number(r.headers.get("retry-after")) >= 1);
    assert.match(r.data.error, /Trop de requêtes/);
    assert.equal((await call("/api/training", { method: "POST", body: {}, ip: "203.0.113.2" })).status, 201);

    // Historique (date invalide comptée aussi : anti-énumération).
    for (let i = 0; i < 3; i++) assert.equal((await call("/api/history?date=pas-une-date")).status, 400);
    assert.equal((await call("/api/history?date=pas-une-date")).status, 429);

    // Invité.
    for (let i = 0; i < 3; i++) await call("/api/guest", { method: "POST", body: { name: "Joueur" } });
    assert.equal((await call("/api/guest", { method: "POST", body: { name: "Joueur" } })).status, 429);

    // Inscription (pseudo déjà pris compté aussi : borne le coût scrypt).
    const reg = () => call("/api/register", { method: "POST", body: { username: "RateTest", password: "motdepasse-ok" }, ip: "203.0.113.3" });
    assert.equal((await reg()).status, 201);
    assert.equal((await reg()).status, 400); // déjà connecté, mais compté quand même
    assert.equal((await reg()).status, 400);
    assert.equal((await reg()).status, 429);

    // Jonction de ligue : codes invalides bornés (anti brute-force).
    const join = () => call("/api/leagues/join", { method: "POST", body: { code: "ZZZZZZ" }, ip: "203.0.113.4" });
    // Il faut un joueur : on réutilise le cookie invité, seule l'IP change.
    for (let i = 0; i < 3; i++) assert.equal((await join()).status, 404);
    assert.equal((await join()).status, 429);
  } finally { server.close(); }
});

test("rate limiting : fenêtre glissante, les requêtes redeviennent possibles après expiration", async () => {
  const { server, call } = await startApp({ rateLimits: { training: { limit: 2, windowMs: 300 } } });
  try {
    assert.equal((await call("/api/training", { method: "POST", body: {} })).status, 201);
    assert.equal((await call("/api/training", { method: "POST", body: {} })).status, 201);
    assert.equal((await call("/api/training", { method: "POST", body: {} })).status, 429);
    await new Promise(r => setTimeout(r, 350));
    assert.equal((await call("/api/training", { method: "POST", body: {} })).status, 201);
  } finally { server.close(); }
});

test("connexion : plafond par IP seule en plus du plafond IP+pseudo", async () => {
  const { server, call } = await startApp({ rateLimits: {
    loginIp: { limit: 3, windowMs: 15 * 60000 },
    loginUser: { limit: 10, windowMs: 15 * 60000 },
  } });
  try {
    const ip = "198.51.100.7";
    await call("/api/register", { method: "POST", body: { username: "CibleLogin", password: "bon-motdepasse" }, ip: "198.51.100.8" });
    // Rotation de pseudos depuis la même IP : chaque pseudo reste sous son
    // plafond, mais le plafond IP seule finit par bloquer.
    for (const name of ["alpha", "bravo", "charlie"]) {
      assert.equal((await call("/api/login", { method: "POST", body: { username: name, password: "faux-faux" }, ip })).status, 401);
    }
    const blocked = await call("/api/login", { method: "POST", body: { username: "CibleLogin", password: "bon-motdepasse" }, ip });
    assert.equal(blocked.status, 429);
    // Depuis une autre IP, la bonne connexion passe.
    const ok = await call("/api/login", { method: "POST", body: { username: "CibleLogin", password: "bon-motdepasse" }, ip: "198.51.100.9" });
    assert.equal(ok.status, 200);
  } finally { server.close(); }
});

test("météo : requêtes simultanées dédupliquées en un seul appel externe", async () => {
  let currentCalls = 0;
  const slowFetch = async (url) => {
    if (new URL(url).searchParams.get("current")) {
      currentCalls++;
      await new Promise(r => setTimeout(r, 120));
    }
    return okFetch(url);
  };
  const { server, call } = await startApp({ fetchFn: slowFetch });
  try {
    const results = await Promise.all(Array.from({ length: 5 }, () => call("/api/state")));
    assert.ok(results.every(r => r.status === 200 && r.data.challenge.todayWeather));
    assert.equal(currentCalls, 1);
  } finally { server.close(); }
});

test("météo : cache négatif court après échec, pas de martelage du quota", async () => {
  let currentCalls = 0;
  const failingFetch = async (url) => {
    if (new URL(url).searchParams.get("current")) {
      currentCalls++;
      return { ok: false, status: 500, json: async () => ({}) };
    }
    return okFetch(url);
  };
  const { server, call } = await startApp({ fetchFn: failingFetch });
  try {
    const first = await call("/api/state");
    assert.equal(first.status, 200);
    assert.equal(first.data.challenge.todayWeather, null);
    const afterFirst = currentCalls;
    assert.ok(afterFirst >= 1);
    const second = await call("/api/state");
    assert.equal(second.data.challenge.todayWeather, null);
    assert.equal(currentCalls, afterFirst, "aucun nouvel appel pendant le cache négatif");
  } finally { server.close(); }
});

test("purge paresseuse : sessions expirées, vieilles manches et tentatives supprimées, données récentes conservées", async () => {
  const { server, db, call } = await startApp();
  try {
    const player = db.prepare("INSERT INTO players (kind, display_name, created_at) VALUES ('guest','Purge',?)")
      .run(new Date().toISOString());
    const pid = Number(player.lastInsertRowid);
    const nowMs = Date.now();
    db.prepare("INSERT INTO sessions (token_hash, player_id, expires_at) VALUES ('expiree', ?, ?)").run(pid, nowMs - 1000);
    db.prepare("INSERT INTO sessions (token_hash, player_id, expires_at) VALUES ('valide', ?, ?)").run(pid, nowMs + 86400000);
    const round = (id, createdAt) => db.prepare(
      "INSERT INTO training_rounds (id, player_key, city_name, round_date, metrics_json, actuals_json, created_at) VALUES (?, 'p1', 'Lyon', '2026-01-01', '[]', '{}', ?)"
    ).run(id, createdAt);
    round("vieille", new Date(nowMs - 8 * 86400000).toISOString());
    round("recente", new Date(nowMs - 3600000).toISOString());
    db.prepare("INSERT INTO login_attempts (attempt_key, count, window_start) VALUES ('ancienne', 5, ?)").run(nowMs - 2 * 3600000);
    db.prepare("INSERT INTO login_attempts (attempt_key, count, window_start) VALUES ('recente', 5, ?)").run(nowMs - 60000);

    // La première requête déclenche la purge.
    assert.equal((await call("/health")).status, 200);

    assert.deepEqual(db.prepare("SELECT token_hash FROM sessions").all().map(r => r.token_hash), ["valide"]);
    assert.deepEqual(db.prepare("SELECT id FROM training_rounds").all().map(r => r.id), ["recente"]);
    assert.deepEqual(db.prepare("SELECT attempt_key FROM login_attempts").all().map(r => r.attempt_key), ["recente"]);
    // Le joueur et ses données de jeu ne sont pas touchés.
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM players").get().n, 1);
  } finally { server.close(); }
});

test("HSTS présent en HTTPS, absent en HTTP local", async () => {
  const { server, call } = await startApp();
  try {
    const https = await call("/health", { headers: { "x-forwarded-proto": "https" } });
    assert.match(https.headers.get("strict-transport-security") || "", /max-age=31536000/);
    const http = await call("/health");
    assert.equal(http.headers.get("strict-transport-security"), null);
  } finally { server.close(); }
});
