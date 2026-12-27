import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server/index.mjs";

// API utilisée par l'application mobile native (Capacitor) : CORS limité aux
// origines locales de l'app, session par jeton Bearer, suppression de compte.
let now = new Date("2026-12-26T13:30:00Z");
const fakeFetch = async () => ({ ok: true, status: 200, json: async () => ({
  current: { temperature_2m: 7.2, relative_humidity_2m: 81, weather_code: 3, wind_speed_10m: 12.4, precipitation: 0 },
  daily: { temperature_2m_max: [9.1], temperature_2m_min: [3.4], precipitation_sum: [0.2], wind_gusts_10m_max: [38], sunshine_duration: [7200] },
}) });

let server, base;
before(async () => {
  ({ server } = createApp({ dbPath: ":memory:", fetchFn: fakeFetch, nowFn: () => now }));
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

async function call(path, { method = "GET", body, token, origin = "capacitor://localhost", app = true } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(origin ? { Origin: origin } : {}),
      ...(app ? { "X-Pop-Client": "app" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})), headers: res.headers };
}

test("CORS : origine app autorisée, origine tierce refusée, preflight OK", async () => {
  const ok = await call("/api/state");
  assert.equal(ok.headers.get("access-control-allow-origin"), "capacitor://localhost");
  const ko = await call("/api/state", { origin: "https://site-tiers.example" });
  assert.equal(ko.headers.get("access-control-allow-origin"), null);
  const pre = await fetch(base + "/api/prediction", {
    method: "OPTIONS",
    headers: { Origin: "https://localhost", "Access-Control-Request-Method": "POST" },
  });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), "https://localhost");
});

test("invité app : jeton Bearer reçu, session reconnue sans cookie", async () => {
  const guest = await call("/api/guest", { method: "POST", body: { name: "Mobile" } });
  assert.equal(guest.status, 201);
  assert.ok(guest.data.sessionToken, "jeton de session renvoyé à l'app");
  const state = await call("/api/state", { token: guest.data.sessionToken });
  assert.equal(state.data.player.displayName, "Mobile");
  const anon = await call("/api/state", { token: "jeton-invalide" });
  assert.equal(anon.data.player, null);
});

test("web : aucun jeton exposé en JSON sans l'en-tête app", async () => {
  const guest = await call("/api/guest", { method: "POST", body: { name: "Web" }, app: false, origin: null });
  assert.equal(guest.status, 201);
  assert.equal(guest.data.sessionToken, undefined);
  assert.match(guest.headers.get("set-cookie") || "", /pop_session=/);
});

test("compte app : inscription, connexion, suppression avec mot de passe", async () => {
  const reg = await call("/api/register", { method: "POST", body: { username: "mobileur", password: "motdepasse1" } });
  assert.equal(reg.status, 201);
  assert.ok(reg.data.sessionToken);
  const badDelete = await call("/api/account", { method: "DELETE", token: reg.data.sessionToken, body: { password: "faux" } });
  assert.equal(badDelete.status, 401);
  const login = await call("/api/login", { method: "POST", body: { username: "mobileur", password: "motdepasse1" } });
  assert.equal(login.status, 200);
  assert.ok(login.data.sessionToken);
  const del = await call("/api/account", { method: "DELETE", token: login.data.sessionToken, body: { password: "motdepasse1" } });
  assert.equal(del.status, 200);
  const state = await call("/api/state", { token: login.data.sessionToken });
  assert.equal(state.data.player, null, "session invalidée après suppression");
  const relogin = await call("/api/login", { method: "POST", body: { username: "mobileur", password: "motdepasse1" } });
  assert.equal(relogin.status, 401, "compte bien supprimé");
});

test("profil invité : suppression sans mot de passe", async () => {
  const guest = await call("/api/guest", { method: "POST", body: { name: "Ephemere" } });
  const del = await call("/api/account", { method: "DELETE", token: guest.data.sessionToken, body: {} });
  assert.equal(del.status, 200);
  const state = await call("/api/state", { token: guest.data.sessionToken });
  assert.equal(state.data.player, null);
});
