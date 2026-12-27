import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp, actualsFromHourly } from "../server/index.mjs";
import { challengeForDate } from "../server/lib.mjs";

// Horloge figée : 26/12/2026 14 h 30 Paris (lancement, défi du 27 ouvert).
let now = new Date("2026-12-26T13:30:00Z");
const weatherCalls = [];
const fakeFetch = async (url) => {
  weatherCalls.push(String(url));
  const u = new URL(url);
  if (u.pathname.includes("forecast") && u.searchParams.get("current")) {
    return { ok: true, status: 200, json: async () => ({
      current: { temperature_2m: 7.2, relative_humidity_2m: 81, weather_code: 3, wind_speed_10m: 12.4, precipitation: 0 },
      daily: { temperature_2m_max: [9.1], temperature_2m_min: [3.4], precipitation_sum: [0.2], wind_gusts_10m_max: [38], sunshine_duration: [7200] },
    }) };
  }
  // Séries horaires : journée synthétique complète 0 h–23 h
  const ds = u.searchParams.get("start_date");
  const time = Array.from({ length: 24 }, (_, h) => `${ds}T${String(h).padStart(2, "0")}:00`);
  return { ok: true, status: 200, json: async () => ({ hourly: {
    time,
    temperature_2m: time.map((_, h) => 2 + h * 0.4),
    precipitation: time.map(() => 0.1),
    wind_gusts_10m: time.map((_, h) => 20 + h),
    relative_humidity_2m: time.map(() => 85),
    sunshine_duration: time.map(() => 900),
  } }) };
};

let server, db, base;
before(async () => {
  ({ server, db } = createApp({ dbPath: ":memory:", fetchFn: fakeFetch, nowFn: () => now }));
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

function client() {
  let cookie = "";
  return {
    async call(path, { method = "GET", body } = {}) {
      const res = await fetch(base + path, {
        method,
        headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const setCookie = res.headers.get("set-cookie");
      if (setCookie) cookie = setCookie.split(";")[0];
      return { status: res.status, data: await res.json().catch(() => ({})), headers: res.headers };
    },
  };
}

test("health + état initial : défi de lancement révélé, météo du jour sans prévisions de demain", async () => {
  const c = client();
  const health = await c.call("/health");
  assert.equal(health.status, 200);
  const { data } = await c.call("/api/state");
  assert.equal(data.challenge.date, "2026-12-27");
  assert.equal(data.challenge.city.name, "Lyon");
  assert.equal(data.challenge.metrics.length, 3);
  assert.equal(data.challenge.timing.open, true);
  assert.ok(data.challenge.todayWeather.currentTemp != null);
  assert.ok(!JSON.stringify(data).includes("tomorrow"));
});

test("invité → pronostic → inscription : pronostic conservé, pseudo unique insensible à la casse", async () => {
  const c = client();
  let r = await c.call("/api/guest", { method: "POST", body: { name: "Lucas" } });
  assert.equal(r.status, 201);
  const { metrics } = challengeForDate("2026-12-27");
  const values = Object.fromEntries(metrics.map(m => [m, m === "rain_mm" ? 1 : m === "gust_kmh" ? 40 : 8]));
  r = await c.call("/api/prediction", { method: "POST", body: { date: "2026-12-27", values } });
  assert.equal(r.status, 200);

  r = await c.call("/api/register", { method: "POST", body: { username: "MeteoLucas", password: "motdepasse-solide" } });
  assert.equal(r.status, 201);
  assert.equal(r.data.player.kind, "account");

  const state = await c.call("/api/state");
  assert.deepEqual(state.data.challenge.myPrediction.values, values);

  const other = client();
  r = await other.call("/api/register", { method: "POST", body: { username: "meteolucas", password: "autre-motdepasse" } });
  assert.equal(r.status, 409);
});

test("connexion : mauvais mot de passe et pseudo inconnu rejetés, reconnexion autre appareil OK", async () => {
  const c = client();
  let r = await c.call("/api/login", { method: "POST", body: { username: "MeteoLucas", password: "faux" } });
  assert.equal(r.status, 401);
  r = await c.call("/api/login", { method: "POST", body: { username: "Personne", password: "faux-faux" } });
  assert.equal(r.status, 401);
  r = await c.call("/api/login", { method: "POST", body: { username: "METEOLUCAS", password: "motdepasse-solide" } });
  assert.equal(r.status, 200);
  const state = await c.call("/api/state");
  assert.ok(state.data.challenge.myPrediction, "pronostic retrouvé sur l'autre appareil");
  r = await c.call("/api/logout", { method: "POST", body: {} });
  assert.equal(r.status, 200);
  const after = await c.call("/api/state");
  assert.equal(after.data.player, null);
});

test("fusion invité à la connexion : pronostics et ligues rattachés au compte", async () => {
  // Compte cible
  const owner = client();
  await owner.call("/api/register", { method: "POST", body: { username: "Capitaine", password: "motdepasse-cap" } });
  // Invité sur un autre appareil : crée une ligue et pronostique
  const guest = client();
  await guest.call("/api/guest", { method: "POST", body: { name: "Invité" } });
  const league = await guest.call("/api/leagues", { method: "POST", body: { name: "Ligue fusion" } });
  assert.equal(league.status, 201);
  const { metrics } = challengeForDate("2026-12-27");
  const values = Object.fromEntries(metrics.map(m => [m, 5]));
  await guest.call("/api/prediction", { method: "POST", body: { date: "2026-12-27", values } });
  // Connexion au compte depuis l'appareil invité
  const r = await guest.call("/api/login", { method: "POST", body: { username: "Capitaine", password: "motdepasse-cap" } });
  assert.equal(r.status, 200);
  const leagues = await guest.call("/api/leagues");
  assert.ok(leagues.data.leagues.some(l => l.code === league.data.league.code), "ligue de l'invité rattachée");
  const state = await guest.call("/api/state");
  assert.ok(state.data.challenge.myPrediction, "pronostic de l'invité rattaché");
});

test("ligues : créer, rejoindre par code, code invalide rejeté", async () => {
  const a = client();
  await a.call("/api/guest", { method: "POST", body: { name: "Alice" } });
  const created = await a.call("/api/leagues", { method: "POST", body: { name: "Les amis" } });
  assert.equal(created.status, 201);
  assert.match(created.data.league.code, /^[A-Z0-9]{6}$/);
  const b = client();
  await b.call("/api/guest", { method: "POST", body: { name: "Bob" } });
  let r = await b.call("/api/leagues/join", { method: "POST", body: { code: created.data.league.code.toLowerCase() } });
  assert.equal(r.status, 200);
  r = await b.call("/api/leagues/join", { method: "POST", body: { code: "ZZZZZZ" } });
  assert.equal(r.status, 404);
  const leagues = await b.call("/api/leagues");
  assert.equal(leagues.data.leagues[0].members, 2);
});

test("pronostic fermé après 23 h et valeurs hors bornes rejetées", async () => {
  const c = client();
  await c.call("/api/guest", { method: "POST", body: { name: "Tardif" } });
  const { metrics } = challengeForDate("2026-12-27");
  const bad = Object.fromEntries(metrics.map(m => [m, 9999]));
  let r = await c.call("/api/prediction", { method: "POST", body: { date: "2026-12-27", values: bad } });
  assert.equal(r.status, 400);
  now = new Date("2026-12-26T22:30:00Z"); // 23 h 30 Paris
  const values = Object.fromEntries(metrics.map(m => [m, 5]));
  r = await c.call("/api/prediction", { method: "POST", body: { date: "2026-12-27", values } });
  assert.equal(r.status, 403);
  now = new Date("2026-12-26T13:30:00Z");
});

test("résultats paresseux après 20 h 30 + classements quotidien et hebdomadaire", async () => {
  now = new Date("2026-12-27T19:45:00Z"); // 20 h 45 Paris le 27
  const c = client();
  await c.call("/api/login", { method: "POST", body: { username: "MeteoLucas", password: "motdepasse-solide" } });
  const state = await c.call("/api/state");
  assert.equal(state.data.latestResults.date, "2026-12-27");
  assert.equal(state.data.latestResults.available, true);
  assert.ok(state.data.latestResults.myPrediction.score >= 0);
  assert.ok(state.data.latestResults.ranking.length >= 1);
  const rankings = await c.call("/api/rankings");
  assert.ok(rankings.data.daily.length >= 1);
  assert.ok(rankings.data.weekly.length >= 1);
  assert.ok(rankings.data.weekly[0].total >= rankings.data.daily[0].score - 0.01);
  now = new Date("2026-12-26T13:30:00Z");
});

test("entraînement : manche créée sans révéler les mesures, score immédiat", async () => {
  const c = client();
  await c.call("/api/guest", { method: "POST", body: { name: "Sportif" } });
  const round = await c.call("/api/training", { method: "POST", body: {} });
  assert.equal(round.status, 201);
  assert.equal(round.data.metrics.length, 3);
  assert.ok(!JSON.stringify(round.data).includes("actual"));
  const values = Object.fromEntries(round.data.metrics.map(m => [m.key, 10]));
  const guess = await c.call(`/api/training/${round.data.id}/guess`, { method: "POST", body: { values } });
  assert.equal(guess.status, 200);
  assert.ok(guess.data.score >= 0 && guess.data.score <= 100);
  assert.ok(guess.data.metrics.every(m => m.actual != null));
  const again = await c.call(`/api/training/${round.data.id}/guess`, { method: "POST", body: { values } });
  assert.equal(again.status, 409);
});

test("actualsFromHourly : fenêtre 0 h–20 h", () => {
  const time = Array.from({ length: 24 }, (_, h) => `2027-01-10T${String(h).padStart(2, "0")}:00`);
  const actuals = actualsFromHourly({
    time,
    temperature_2m: time.map((_, h) => h),
    precipitation: time.map(() => 1),
    wind_gusts_10m: time.map((_, h) => h * 2),
    relative_humidity_2m: time.map((_, h) => 50 + h),
    sunshine_duration: time.map(() => 3600),
  }, "2027-01-10");
  assert.equal(actuals.temp_max, 20);
  assert.equal(actuals.temp_min, 0);
  assert.equal(actuals.temp_15h, 15);
  assert.equal(actuals.rain_mm, 20); // intervalles 0 h→20 h
  assert.equal(actuals.gust_kmh, 40);
  assert.equal(actuals.humidity_max, 70);
  assert.equal(actuals.sunshine_h, 20);
});
