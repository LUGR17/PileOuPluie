"use strict";
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtDate = (ds) => new Date(ds + "T12:00:00").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
const fmtNum = (v) => v == null ? "—" : String(v).replace(".", ",");

const SUN = `<svg class="mascot-sun" aria-hidden="true"><use href="#mascot-sun"/></svg>`;
const DROP = `<svg class="mascot-drop" aria-hidden="true"><use href="#mascot-drop"/></svg>`;
const MASCOTS = `<div class="modal-mascots" aria-hidden="true">${SUN}${DROP}</div>`;

let state = null;
let training = null;
let countdownTimer = null;

// ---------- Application mobile (Capacitor) ----------
// Même interface pour le site et l'app native. Dans l'app, l'API est appelée
// sur le serveur public et la session voyage en jeton Bearer stocké sur
// l'appareil (les cookies ne traversent pas l'origine locale de l'app).
// Sur le web, rien ne change : chemins relatifs + cookie HttpOnly.
const IS_NATIVE = Boolean(window.Capacitor?.isNativePlatform?.()) || location.protocol === "capacitor:";
const API_BASE = IS_NATIVE ? "https://pileoupluie.fly.dev" : "";
let sessionToken = IS_NATIVE ? localStorage.getItem("pop_token") : null;
function storeSessionToken(token) {
  sessionToken = token || null;
  if (!IS_NATIVE) return;
  if (token) localStorage.setItem("pop_token", token);
  else localStorage.removeItem("pop_token");
}
const nativePlugin = (name) => (IS_NATIVE ? (window.PopNative?.[name] || window.Capacitor?.Plugins?.[name]) : undefined);

async function api(path, options = {}) {
  const headers = { "Content-Type": "application/json" };
  if (IS_NATIVE) {
    headers["X-Pop-Client"] = "app";
    if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
  }
  const res = await fetch(API_BASE + path, {
    headers,
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (data.sessionToken) storeSessionToken(data.sessionToken);
  if (!res.ok) throw new Error(data.error || "Erreur réseau");
  return data;
}
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  setTimeout(() => t.classList.add("hidden"), 3200);
}

// ---------- Onglets ----------
document.querySelectorAll("#tabs button").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#tabs button").forEach(b => {
      b.classList.toggle("active", b === btn);
      b.setAttribute("aria-selected", b === btn ? "true" : "false");
    });
    document.querySelectorAll(".tab").forEach(s => s.classList.toggle("active", s.id === "tab-" + btn.dataset.tab));
    if (btn.dataset.tab === "ligues") loadLeagues();
    if (btn.dataset.tab === "classements") loadRankings();
    window.scrollTo({ top: 0 });
  });
});
function showTab(name) { document.querySelector(`#tabs button[data-tab="${name}"]`).click(); }

// ---------- Compte ----------
function renderAccountBar() {
  const bar = $("#account-bar");
  const p = state?.player;
  if (!p) {
    bar.innerHTML = `<button class="ghost" id="btn-guest">Invité</button><button class="ghost" id="btn-login">Se connecter</button>`;
    $("#btn-guest").onclick = () => openAuth("guest");
    $("#btn-login").onclick = () => openAuth("login");
  } else if (p.kind === "guest") {
    bar.innerHTML = `<span class="player-chip">${esc(p.displayName)} <span class="kind">invité</span></span><button class="ghost" id="btn-register">Créer un compte</button><button class="link" id="btn-delete-account">Supprimer mon profil</button>`;
    $("#btn-register").onclick = () => openAuth("register");
    $("#btn-delete-account").onclick = openDeleteAccount;
  } else {
    bar.innerHTML = `<span class="player-chip">@${esc(p.username)}</span><button class="ghost" id="btn-logout">Déconnexion</button><button class="link" id="btn-delete-account">Supprimer mon compte</button>`;
    $("#btn-logout").onclick = async () => { await api("/api/logout", { method: "POST", body: {} }); storeSessionToken(null); toast("Déconnecté."); await loadState(); };
    $("#btn-delete-account").onclick = openDeleteAccount;
  }
}

function openAuth(mode) {
  const modal = $("#auth-modal");
  const content = $("#auth-content");
  modal.classList.remove("hidden");
  if (mode === "guest") {
    content.innerHTML = `
      ${MASCOTS}
      <h2>Mode invité</h2>
      <p class="muted">Juste un prénom, aucun compte. Ton profil reste sur cet appareil.</p>
      <label class="f" for="auth-name">Prénom</label>
      <input type="text" id="auth-name" maxlength="30" autocomplete="given-name" placeholder="Ex. Lucas">
      <div class="error hidden" id="auth-error"></div>
      <button class="primary mint" id="auth-submit">C'est parti !</button>
      <p class="small muted">Tu pourras créer un compte plus tard : tes pronostics et ligues seront conservés.</p>`;
    $("#auth-submit").onclick = async () => {
      try {
        await api("/api/guest", { method: "POST", body: { name: $("#auth-name").value } });
        closeAuth(); toast("Bienvenue dans l'arène !"); await loadState();
      } catch (e) { showAuthError(e.message); }
    };
  } else if (mode === "register") {
    content.innerHTML = `
      ${MASCOTS}
      <h2>Créer un compte</h2>
      <p class="muted">Pseudo + mot de passe, pour retrouver ton profil, tes pronostics et tes ligues sur tous tes appareils.</p>
      <label class="f" for="auth-username">Pseudo</label>
      <input type="text" id="auth-username" maxlength="20" autocomplete="username" placeholder="3 à 20 caractères">
      <label class="f" for="auth-password">Mot de passe</label>
      <input type="password" id="auth-password" autocomplete="new-password" placeholder="8 caractères minimum">
      <div class="warn"><strong>Aucune récupération de mot de passe n'est prévue</strong> : pas d'e-mail, pas de code de secours. Si tu oublies ton mot de passe, ce compte sera <strong>définitivement inaccessible</strong>.</div>
      <div class="error hidden" id="auth-error"></div>
      <button class="primary" id="auth-submit">Créer mon compte</button>
      <p class="small muted">Déjà un compte ? <button class="link" id="auth-switch">Se connecter</button></p>`;
    $("#auth-switch").onclick = () => openAuth("login");
    $("#auth-submit").onclick = async () => {
      try {
        await api("/api/register", { method: "POST", body: { username: $("#auth-username").value, password: $("#auth-password").value } });
        closeAuth(); toast("Compte créé, bienvenue !"); await loadState();
      } catch (e) { showAuthError(e.message); }
    };
  } else {
    content.innerHTML = `
      ${MASCOTS}
      <h2>Se connecter</h2>
      <label class="f" for="auth-username">Pseudo</label>
      <input type="text" id="auth-username" maxlength="20" autocomplete="username">
      <label class="f" for="auth-password">Mot de passe</label>
      <input type="password" id="auth-password" autocomplete="current-password">
      <div class="error hidden" id="auth-error"></div>
      <button class="primary blue" id="auth-submit">Connexion</button>
      <p class="small muted">Pas encore de compte ? <button class="link" id="auth-switch">Créer un compte</button> ·
      <button class="link" id="auth-guest">Jouer en invité</button></p>
      <p class="small muted">Mot de passe oublié ? Aucune récupération n'est prévue : crée un nouveau compte ou joue en invité.</p>`;
    $("#auth-switch").onclick = () => openAuth("register");
    $("#auth-guest").onclick = () => openAuth("guest");
    $("#auth-submit").onclick = async () => {
      try {
        await api("/api/login", { method: "POST", body: { username: $("#auth-username").value, password: $("#auth-password").value } });
        closeAuth(); toast("Connecté !"); await loadState();
      } catch (e) { showAuthError(e.message); }
    };
  }
  const first = content.querySelector("input");
  if (first) first.focus();
}
// Suppression du compte / profil invité (exigée par les stores, utile partout).
function openDeleteAccount() {
  const p = state?.player;
  if (!p) return;
  const modal = $("#auth-modal");
  const content = $("#auth-content");
  modal.classList.remove("hidden");
  content.innerHTML = `
    ${MASCOTS}
    <h2>${p.kind === "account" ? "Supprimer mon compte" : "Supprimer mon profil invité"}</h2>
    <p class="muted">Définitif et immédiat : pronostics, scores, appartenances aux ligues
    et ligues que tu as créées seront supprimés. Impossible à annuler.</p>
    ${p.kind === "account" ? `
    <label class="f" for="delete-password">Confirme avec ton mot de passe</label>
    <input type="password" id="delete-password" autocomplete="current-password">` : ""}
    <div class="error hidden" id="auth-error"></div>
    <button class="primary" id="delete-submit">Oui, tout supprimer</button>
    <p class="small muted"><button class="link" id="delete-cancel">Non, je reste</button></p>`;
  $("#delete-cancel").onclick = closeAuth;
  $("#delete-submit").onclick = async () => {
    try {
      await api("/api/account", {
        method: "DELETE",
        body: p.kind === "account" ? { password: $("#delete-password").value } : {},
      });
      storeSessionToken(null);
      closeAuth();
      toast("Compte supprimé. À bientôt peut-être !");
      await loadState();
    } catch (e) { showAuthError(e.message); }
  };
  const first = content.querySelector("input");
  if (first) first.focus();
}
function showAuthError(msg) { const e = $("#auth-error"); e.textContent = msg; e.classList.remove("hidden"); }
function closeAuth() { $("#auth-modal").classList.add("hidden"); }
$("#auth-close").onclick = closeAuth;
$("#auth-modal").addEventListener("click", (e) => { if (e.target.id === "auth-modal") closeAuth(); });

// ---------- Manches à estimer ----------
function scaleText(m) {
  const parts = m.scale.map(([t, pct]) => `≤ ${fmtNum(t)} ${m.unit} : ${pct} %`);
  return "Écart → points : " + parts.join(" · ") + " · au-delà : 0";
}
function metricInputs(metrics, values = {}) {
  return metrics.map((m, i) => {
    const v = values[m.key] ?? defaultGuess(m);
    return `<div class="metric manche manche-${i + 1}">
      <div class="manche-head">
        <span class="manche-num">${i + 1}</span>
        <span class="manche-title">Manche ${i + 1} — ${esc(m.label)}<span class="unit">en ${esc(m.unit)} · 33,3 pts max</span></span>
      </div>
      <div class="row">
        <input type="range" min="${m.min}" max="${m.max}" step="${m.step}" value="${v}" data-range="${m.key}"
               aria-label="${esc(m.label)} (curseur)">
        <input type="number" min="${m.min}" max="${m.max}" step="${m.step}" value="${v}" data-number="${m.key}"
               inputmode="decimal" aria-label="${esc(m.label)} en ${esc(m.unit)}">
      </div>
      <div class="scale">${scaleText(m)}<span class="pts-chip">1/3 du score</span></div>
    </div>`;
  }).join("");
}
function defaultGuess(m) {
  return { temp_max: 18, temp_min: 8, temp_15h: 16, rain_mm: 2, gust_kmh: 40, humidity_max: 80, sunshine_h: 5 }[m.key] ?? 0;
}
function bindMetricInputs(root) {
  root.querySelectorAll("[data-range]").forEach(range => {
    const num = root.querySelector(`[data-number="${range.dataset.range}"]`);
    range.addEventListener("input", () => { num.value = range.value; });
    num.addEventListener("input", () => { if (num.value !== "") range.value = num.value; });
  });
}
function readMetricInputs(root, metrics) {
  const values = {};
  for (const m of metrics) values[m.key] = Number(root.querySelector(`[data-number="${m.key}"]`).value);
  return values;
}

// ---------- Compte à rebours (heure de Paris) ----------
function parisSecondsLeftToday(targetHour, targetMin) {
  const parts = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris", hour12: false,
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date());
  const get = (t) => Number(parts.find(p => p.type === t).value) % 24;
  const nowSec = get("hour") * 3600 + get("minute") * 60 + get("second");
  return targetHour * 3600 + targetMin * 60 - nowSec;
}
function startCountdown() {
  clearInterval(countdownTimer);
  const el = $("#countdown-live");
  if (!el) return;
  const tick = () => {
    const left = parisSecondsLeftToday(23, 0);
    if (left <= 0) { el.textContent = "23 h 00"; clearInterval(countdownTimer); return; }
    const h = Math.floor(left / 3600), m = Math.floor((left % 3600) / 60), s = left % 60;
    el.textContent = `${h} h ${String(m).padStart(2, "0")} min ${String(s).padStart(2, "0")} s`;
  };
  tick();
  countdownTimer = setInterval(tick, 1000);
}

// ---------- Défi ----------
function todayWeatherHtml(w) {
  if (!w) return `<p class="muted small">Météo du jour temporairement indisponible.</p>`;
  const cell = (v, l) => `<div class="cell"><div class="v">${v}</div><div class="l">${l}</div></div>`;
  return `<h3 class="today-title">Météo du jour sur place</h3><div class="today-grid">
    ${cell(fmtNum(w.currentTemp) + " °C", "Actuellement")}
    ${cell(fmtNum(w.todayMin) + " / " + fmtNum(w.todayMax) + " °C", "Min / Max du jour")}
    ${cell(fmtNum(w.todayRainMm) + " mm", "Pluie du jour")}
    ${cell(fmtNum(w.todayGustKmh) + " km/h", "Rafales du jour")}
    ${cell(fmtNum(w.todaySunshineH) + " h", "Soleil du jour")}
    ${cell(fmtNum(w.humidity) + " %", "Humidité actuelle")}
  </div><p class="small muted">Indices du jour uniquement : les prévisions de demain ne sont jamais affichées avant de jouer.</p>`;
}

function tierBadge(tier) {
  const cls = tier === "grande" ? "tier-grande" : tier === "moyenne" ? "tier-moyenne" : "tier-decouverte";
  return `<span class="badge ${cls}">${esc(tier)}</span>`;
}

function renderChallenge() {
  const el = $("#tab-defi");
  const c = state.challenge;
  clearInterval(countdownTimer);
  if (!c.city) {
    el.innerHTML = `<div class="card hero">
      <div class="hero-mascots">${SUN}<span class="vs-badge">VS</span>${DROP}</div>
      <span class="level-badge">Prochain niveau</span>
      <div class="city-name">???</div>
      <p class="status-line">La ville de demain sera révélée à <span class="countdown">20 h 30</span></p>
      <p class="muted"><strong>Pronostics ouverts de 20 h 30 à 23 h</strong>, résultats le lendemain à 20 h 30.</p>
    </div>`;
    return;
  }
  const t = c.timing;
  let status;
  if (t.open) status = `<p class="status-line">Pronostics ouverts encore <span class="countdown" id="countdown-live">…</span><br>
    <span class="small">Fermeture à 23 h ce soir · résultats ${fmtDate(c.date)} à 20 h 30</span></p>`;
  else if (t.resultsReady) status = `<p class="status-line">Résultats publiés dans l'onglet <strong>Résultats</strong> !</p>`;
  else status = `<p class="status-line">Pronostics fermés — résultats ${fmtDate(c.date)} à <span class="countdown">20 h 30</span><br>
    <span class="small">Mesures de 0 h à 20 h</span></p>`;

  const my = c.myPrediction;
  el.innerHTML = `
  <div class="card hero">
    <div class="hero-mascots">${SUN}<span class="vs-badge">VS</span>${DROP}</div>
    <span class="level-badge">Niveau du ${fmtDate(c.date)}</span>
    <div class="city-name">${esc(c.city.name)}</div>
    <div class="hero-meta">${tierBadge(c.city.tier)}<span class="region-chip">${esc(c.city.region)}</span></div>
    <p class="clue">${esc(c.city.clue)}</p>
    ${status}
  </div>
  <div class="card">
    ${todayWeatherHtml(c.todayWeather)}
  </div>
  <div class="card">
    <h2>À toi de jouer : 3 manches</h2>
    <p class="muted small">Estime ces 3 données pour ${fmtDate(c.date)} (mesures de 0 h à 20 h). Score sur 100, chaque manche vaut un tiers. Même ville pour tout le monde.</p>
    <div id="prediction-form">${metricInputs(c.metrics, my?.values || {})}</div>
    <div class="error hidden" id="prediction-error"></div>
    ${t.open
      ? `<button class="primary" id="btn-predict">${my ? "Modifier mon pronostic" : "Valider mon pronostic"}</button>`
      : my ? `<p class="registered">Pronostic enregistré : ${c.metrics.map(m => `${esc(m.label)} <strong>${fmtNum(my.values[m.key])} ${esc(m.unit)}</strong>`).join(" · ")}</p>`
           : `<p class="muted">Tu n'as pas pronostiqué pour ce défi. Rendez-vous à 20 h 30 pour la ville de demain !</p>`}
  </div>
  <div class="card" id="history-card">
    <h2>${esc(c.city.name)} un ${new Date(c.date + "T12:00:00").toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}, depuis 1950</h2>
    <p class="muted small">Températures min et max ce jour-là chaque année — un indice de saison, pas une prévision.</p>
    <div id="history-body"><p class="muted">Chargement de l'historique…</p></div>
  </div>`;
  bindMetricInputs(el);
  startCountdown();
  const btn = $("#btn-predict");
  if (btn) btn.onclick = async () => {
    if (!state.player) { openAuth("guest"); toast("Choisis d'abord un prénom ou connecte-toi."); return; }
    btn.disabled = true;
    try {
      await api("/api/prediction", { method: "POST", body: { date: c.date, values: readMetricInputs(el, c.metrics) } });
      toast("Pronostic enregistré !");
      await loadState();
    } catch (e) {
      const err = $("#prediction-error"); err.textContent = e.message; err.classList.remove("hidden");
      btn.disabled = false;
    }
  };
  loadHistory(c.date);
}

// ---------- Graphique historique ----------
async function loadHistory(date) {
  const body = $("#history-body");
  if (!body) return;
  try {
    const h = await api(`/api/history?date=${date}`);
    body.innerHTML = historyChartHtml(h);
    bindHistoryChart(h);
  } catch (e) {
    body.innerHTML = `<p class="muted">${esc(e.message)}</p>`;
  }
}
function historyChartHtml(h) {
  const years = h.years;
  const W = 600, H = 300, padL = 40, padR = 12, padT = 16, padB = 32;
  const minY = Math.floor(Math.min(...years.map(y => y.tmin)) - 2);
  const maxY = Math.ceil(Math.max(...years.map(y => y.tmax)) + 2);
  const x0 = years[0].year, x1 = years[years.length - 1].year;
  const X = (yr) => padL + (yr - x0) / Math.max(1, x1 - x0) * (W - padL - padR);
  const Y = (t) => padT + (maxY - t) / (maxY - minY) * (H - padT - padB);
  const band = years.map(y => `${X(y.year).toFixed(1)},${Y(y.tmax).toFixed(1)}`).join(" ") + " " +
    [...years].reverse().map(y => `${X(y.year).toFixed(1)},${Y(y.tmin).toFixed(1)}`).join(" ");
  const lineMax = years.map(y => `${X(y.year).toFixed(1)},${Y(y.tmax).toFixed(1)}`).join(" ");
  const lineMin = years.map(y => `${X(y.year).toFixed(1)},${Y(y.tmin).toFixed(1)}`).join(" ");
  const avgMin = years.reduce((s, y) => s + y.tmin, 0) / years.length;
  const avgMax = years.reduce((s, y) => s + y.tmax, 0) / years.length;
  const hot = years.reduce((a, b) => b.tmax > a.tmax ? b : a);
  const cold = years.reduce((a, b) => b.tmin < a.tmin ? b : a);
  let grid = "";
  for (let t = Math.ceil(minY / 10) * 10; t <= maxY; t += 10) {
    grid += `<line x1="${padL}" x2="${W - padR}" y1="${Y(t)}" y2="${Y(t)}" stroke="#d8d2ba" stroke-width="1.5"/>
      <text x="${padL - 6}" y="${Y(t) + 4}" fill="#3d4a57" font-size="12" font-weight="700" text-anchor="end">${t}°</text>`;
  }
  if (minY < 0 && maxY > 0) {
    grid += `<line x1="${padL}" x2="${W - padR}" y1="${Y(0)}" y2="${Y(0)}" stroke="#141414" stroke-width="2" stroke-dasharray="7 5"/>`;
  }
  let xlabels = "";
  for (let yr = Math.ceil(x0 / 10) * 10; yr <= x1; yr += 10) {
    xlabels += `<text x="${X(yr)}" y="${H - 9}" fill="#3d4a57" font-size="12" font-weight="700" text-anchor="middle">${yr}</text>`;
  }
  return `
  <div class="chart-wrap">
    <svg id="history-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Historique des températures min et max depuis ${h.fromYear}">
      ${grid}
      <polygon points="${band}" fill="rgba(255,179,64,0.42)"/>
      <line x1="${padL}" x2="${W - padR}" y1="${Y(avgMax)}" y2="${Y(avgMax)}" stroke="#ff6a00" stroke-width="2" stroke-dasharray="6 5" opacity="0.75"/>
      <line x1="${padL}" x2="${W - padR}" y1="${Y(avgMin)}" y2="${Y(avgMin)}" stroke="#0f7fd6" stroke-width="2" stroke-dasharray="6 5" opacity="0.75"/>
      <polyline points="${lineMax}" fill="none" stroke="#ff6a00" stroke-width="3" stroke-linejoin="round"/>
      <polyline points="${lineMin}" fill="none" stroke="#0f7fd6" stroke-width="3" stroke-linejoin="round"/>
      <line id="history-cursor" y1="${padT}" y2="${H - padB}" stroke="#141414" stroke-width="2.5" opacity="0"/>
      ${xlabels}
    </svg>
  </div>
  <div class="legend">
    <span><span class="sw sw-max"></span>Max (moy. ${fmtNum(Math.round(avgMax * 10) / 10)} °C)</span>
    <span><span class="sw sw-min"></span>Min (moy. ${fmtNum(Math.round(avgMin * 10) / 10)} °C)</span>
    <span><span class="sw sw-band"></span>Zone entre les courbes</span>
  </div>
  <p id="history-detail">Touche le graphique pour le détail par année.</p>
  <div class="records">
    <div class="record hot">Record chaud<span class="rv">${fmtNum(hot.tmax)} °C</span>en ${hot.year}</div>
    <div class="record cold">Record froid<span class="rv">${fmtNum(cold.tmin)} °C</span>en ${cold.year}</div>
  </div>
  <p class="small muted">Source : ${esc(h.source)} — ${h.fromYear} à ${h.toYear} (${years.length} années).${h.fallback ? " L'historique complet depuis 1950 reviendra dès que la source principale sera disponible." : ""}</p>`;
}
function bindHistoryChart(h) {
  const svg = $("#history-svg");
  if (!svg) return;
  const detail = $("#history-detail");
  const cursor = $("#history-cursor");
  const years = h.years;
  const W = 600, padL = 40, padR = 12;
  const x0 = years[0].year, x1 = years[years.length - 1].year;
  const show = (clientX) => {
    const rect = svg.getBoundingClientRect();
    const x = (clientX - rect.left) / rect.width * W;
    const yr = x0 + (x - padL) / (W - padL - padR) * (x1 - x0);
    const nearest = years.reduce((a, b) => Math.abs(b.year - yr) < Math.abs(a.year - yr) ? b : a);
    const cx = padL + (nearest.year - x0) / Math.max(1, x1 - x0) * (W - padL - padR);
    cursor.setAttribute("x1", cx); cursor.setAttribute("x2", cx); cursor.setAttribute("opacity", "0.85");
    detail.innerHTML = `<strong>${nearest.year}</strong>&nbsp;: min ${fmtNum(nearest.tmin)} °C · max ${fmtNum(nearest.tmax)} °C`;
  };
  svg.addEventListener("pointermove", (e) => show(e.clientX));
  svg.addEventListener("pointerdown", (e) => show(e.clientX));
}

// ---------- Résultats / classements ----------
function rankingTable(rows, scoreLabel = "Score") {
  if (!rows?.length) return `<p class="muted">Pas encore de scores. À toi d'ouvrir le tableau !</p>`;
  return `<div class="table-scroll"><table><thead><tr><th>Rang</th><th>Joueur</th><th class="num">${scoreLabel}</th></tr></thead><tbody>
    ${rows.map((r, i) => `<tr>
      <td><span class="rank-badge ${i < 3 ? "r" + (i + 1) : ""}">${i + 1}</span></td>
      <td>${esc(r.name)}${r.kind === "guest" ? ' <span class="muted small">(invité)</span>' : ""}</td>
      <td class="num score-cell">${fmtNum(r.score ?? r.total)}${r.days ? ` <span class="muted small">(${r.days} j)</span>` : ""}</td></tr>`).join("")}
  </tbody></table></div>`;
}
function detailTable(metrics, my) {
  return `<div class="table-scroll"><table><thead><tr><th>Manche</th><th class="num">Réel</th><th class="num">Toi</th><th class="num">Pts</th></tr></thead>
  <tbody>${metrics.map((m, i) => {
    const d = my?.detail?.find(x => x.metric === m.key);
    return `<tr><td><span class="rank-badge">${i + 1}</span> ${esc(m.label)}</td>
      <td class="num"><strong>${fmtNum(m.actual)} ${esc(m.unit)}</strong></td>
      <td class="num">${d ? fmtNum(d.guess) + " " + esc(m.unit) : "—"}</td>
      <td class="num score-cell">${d ? fmtNum(d.points) : "—"}</td></tr>`;
  }).join("")}</tbody></table></div>`;
}
function renderResults() {
  const el = $("#tab-resultats");
  const r = state.latestResults;
  if (!r.available) {
    el.innerHTML = `<div class="card results-hero">
      <div class="hero-mascots">${SUN}<span class="vs-badge">VS</span>${DROP}</div>
      <span class="level-badge">Résultats du ${fmtDate(r.date)}</span>
      <div class="city-name">${esc(r.city)}</div>
      ${r.date < state.parisDate
        ? `<p>Les résultats sont temporairement indisponibles (source météo saturée). Ils seront publiés dès son retour, sans action de ta part.</p>`
        : `<p class="status-line">Verdict à <span class="countdown">20 h 30</span></p>`}
    </div>`;
    return;
  }
  const my = r.myPrediction;
  el.innerHTML = `<div class="card results-hero">
    <span class="level-badge">Résultats du ${fmtDate(r.date)}</span>
    <div class="city-name">${esc(r.city)}</div>
    ${my?.score != null ? `<div class="score-big">${fmtNum(my.score)}<span class="of"> / 100</span></div>` : ""}
    ${!my ? `<p class="muted">Tu n'avais pas pronostiqué ce jour-là.</p>` : ""}
  </div>
  <div class="card">
    <h2>Détail des manches</h2>
    ${detailTable(r.metrics, my)}
    <p class="small muted">Mesures de 0 h à 20 h — source : ${esc(r.source)}.</p>
  </div>
  <div class="card"><h2>Tableau des scores du jour</h2>${rankingTable(r.ranking)}</div>`;
}

// ---------- Ligues ----------
async function loadLeagues() {
  const el = $("#tab-ligues");
  if (!state.player) {
    el.innerHTML = `<div class="card">
      <div class="modal-mascots" aria-hidden="true">${SUN}${DROP}</div>
      <h2>Salons de ligue</h2>
      <p>Crée une ligue entre amis ou rejoins-en une avec un code. Il faut d'abord un prénom ou un compte.</p>
      <button class="primary mint" id="league-auth">Jouer en invité</button></div>`;
    $("#league-auth").onclick = () => openAuth("guest");
    return;
  }
  el.innerHTML = `<div class="card"><p class="muted">Chargement des ligues…</p></div>`;
  try {
    const data = await api("/api/leagues");
    el.innerHTML = `
    <div class="card"><h2>Créer un salon</h2>
      <label class="f" for="league-name">Nom de la ligue</label>
      <input type="text" id="league-name" maxlength="40" placeholder="Ex. Les météorologues du dimanche">
      <div class="error hidden" id="league-error"></div>
      <button class="primary" id="btn-create-league">Créer et obtenir un code</button>
    </div>
    <div class="card"><h2>Rejoindre un salon</h2>
      <label class="f" for="league-code">Code de la ligue</label>
      <input type="text" id="league-code" maxlength="10" placeholder="Ex. K7PX2A" autocomplete="off">
      <button class="primary blue" id="btn-join-league">Rejoindre</button>
    </div>
    ${data.leagues.map(l => `<div class="card salon">
      <div class="league-head"><h2>${esc(l.name)}</h2><span class="code">${esc(l.code)}</span></div>
      <p class="muted small">${l.members} membre(s) · partage le code pour inviter tes amis
      <button class="link" data-copy="${esc(l.code)}">Copier le code</button></p>
      <h3>Scores du jour (${fmtDate(data.resultsDate)})</h3>${rankingTable(l.daily)}
      <h3>Scores de la semaine (meilleurs 5 jours)</h3>${rankingTable(l.weekly, "Total")}
    </div>`).join("") || `<div class="card"><p class="muted">Tu n'es dans aucune ligue pour l'instant. Crée ton salon !</p></div>`}`;
    $("#btn-create-league").onclick = async () => {
      try {
        const r = await api("/api/leagues", { method: "POST", body: { name: $("#league-name").value } });
        toast(`Ligue créée ! Code : ${r.league.code}`);
        loadLeagues();
      } catch (e) { const err = $("#league-error"); err.textContent = e.message; err.classList.remove("hidden"); }
    };
    $("#btn-join-league").onclick = async () => {
      try {
        const r = await api("/api/leagues/join", { method: "POST", body: { code: $("#league-code").value } });
        toast(`Tu as rejoint « ${r.league.name} » !`);
        loadLeagues();
      } catch (e) { toast(e.message); }
    };
    el.querySelectorAll("[data-copy]").forEach(b => b.onclick = async () => {
      const code = b.dataset.copy;
      const text = `Rejoins ma ligue PileOuPluie avec le code ${code} : chaque jour une ville, trois données météo à estimer !`;
      try {
        const Share = nativePlugin("Share");
        if (Share) { await Share.share({ title: "PileOuPluie", text, dialogTitle: "Inviter dans ma ligue" }); return; }
        if (navigator.share) { await navigator.share({ title: "PileOuPluie", text }); return; }
        await navigator.clipboard.writeText(code); toast("Code copié !");
      } catch { toast("Code : " + code); }
    });
  } catch (e) {
    el.innerHTML = `<div class="card"><p class="error">${esc(e.message)}</p></div>`;
  }
}

// ---------- Classements ----------
async function loadRankings() {
  const el = $("#tab-classements");
  el.innerHTML = `<div class="card"><p class="muted">Chargement…</p></div>`;
  try {
    const data = await api("/api/rankings");
    el.innerHTML = `
    <div class="card"><h2>Tableau national du jour</h2>
      <p class="muted small">Résultats du ${fmtDate(data.resultsDate)}</p>${rankingTable(data.daily)}</div>
    <div class="card"><h2>Tableau national de la semaine</h2>
      <p class="muted small">Meilleurs 5 jours sur 7, même score que les ligues.</p>${rankingTable(data.weekly, "Total")}</div>`;
  } catch (e) {
    el.innerHTML = `<div class="card"><p class="error">${esc(e.message)}</p></div>`;
  }
}

// ---------- Entraînement / mode libre ----------
function renderTrainingIntro() {
  const el = $("#tab-entrainement");
  el.innerHTML = `<div class="card">
    <div class="modal-mascots" aria-hidden="true">${SUN}${DROP}</div>
    <h2>Mode libre</h2>
    <p>Une ville et un jour passé réels, trois manches à estimer, score immédiat avec le détail par manche.</p>
    <p class="muted small">Sans enjeu pour les classements — parfait pour calibrer ton intuition météo.</p>
    <button class="primary mint" id="btn-training">Nouvelle manche</button>
    <div class="error hidden" id="training-error"></div></div>
    <div id="training-body"></div>`;
  $("#btn-training").onclick = startTraining;
}
async function startTraining() {
  const btn = $("#btn-training");
  btn.disabled = true; btn.textContent = "Préparation de la manche…";
  try {
    training = await api("/api/training", { method: "POST", body: {} });
    const body = $("#training-body");
    body.innerHTML = `<div class="card hero">
        <span class="level-badge">Mode libre · ${fmtDate(training.date)}</span>
        <div class="city-name">${esc(training.city.name)}</div>
        <div class="hero-meta">${tierBadge(training.city.tier)}<span class="region-chip">${esc(training.city.region)}</span></div>
        <p class="clue">${esc(training.city.clue)}</p>
      </div>
      <div class="card">
        <h2>3 manches à estimer</h2>
        <p class="muted small">Estime ces 3 données pour cette journée passée (mesures de 0 h à 20 h).</p>
        <div id="training-form">${metricInputs(training.metrics)}</div>
        <div class="error hidden" id="training-guess-error"></div>
        <button class="primary" id="btn-training-guess">Voir mon score</button>
      </div>`;
    bindMetricInputs(body);
    $("#btn-training-guess").onclick = submitTraining;
    body.scrollIntoView({ behavior: "smooth" });
  } catch (e) {
    const err = $("#training-error"); err.textContent = e.message; err.classList.remove("hidden");
  } finally {
    btn.disabled = false; btn.textContent = "Nouvelle manche";
  }
}
async function submitTraining() {
  const body = $("#training-body");
  try {
    const r = await api(`/api/training/${training.id}/guess`, {
      method: "POST", body: { values: readMetricInputs(body, training.metrics) },
    });
    const my = { detail: r.metrics.map(m => ({ metric: m.key, guess: m.guess, points: m.points })) };
    body.innerHTML = `<div class="card results-hero">
        <span class="level-badge">${esc(training.city.name)} · ${fmtDate(training.date)}</span>
        <div class="score-big">${fmtNum(r.score)}<span class="of"> / 100</span></div>
      </div>
      <div class="card">
        <h2>Détail des manches</h2>
        ${detailTable(r.metrics, my)}
        <p class="small muted">Données réelles Open-Meteo (archive).</p>
        <button class="primary mint" id="btn-training-again">Rejouer une manche</button>
      </div>`;
    $("#btn-training-again").onclick = startTraining;
    body.scrollIntoView({ behavior: "smooth" });
  } catch (e) {
    const err = $("#training-guess-error"); err.textContent = e.message; err.classList.remove("hidden");
  }
}

// ---------- Démarrage ----------
// Réglages natifs (app uniquement, sans effet sur le web) : barre de statut
// aux couleurs du jeu, bouton retour Android, splash masqué après chargement.
function initNative() {
  if (!IS_NATIVE) return;
  nativePlugin("StatusBar")?.setStyle({ style: "LIGHT" }).catch(() => {});
  nativePlugin("StatusBar")?.setBackgroundColor({ color: "#ffd21f" }).catch(() => {});
  nativePlugin("App")?.addListener("backButton", () => {
    const modal = $("#auth-modal");
    if (!modal.classList.contains("hidden")) closeAuth();
    else nativePlugin("App")?.minimizeApp();
  });
}
async function loadState() {
  try {
    state = await api("/api/state");
  } catch (e) {
    $("#tab-defi").innerHTML = `<div class="card"><p class="error">Impossible de charger le jeu : ${esc(e.message)}</p></div>`;
    nativePlugin("SplashScreen")?.hide().catch(() => {});
    return;
  }
  renderAccountBar();
  renderChallenge();
  renderResults();
  renderTrainingIntro();
  nativePlugin("SplashScreen")?.hide().catch(() => {});
}
initNative();
loadState();
