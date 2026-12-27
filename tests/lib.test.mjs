import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CITIES, cityForDate, challengeForDate, metricsForDate, scoreMetric, scorePrediction,
  challengeTiming, currentChallengeDate, latestResultsDate, addDays, weekDates, parisToday,
} from "../server/lib.mjs";

// Construit un instant UTC correspondant à une heure murale Europe/Paris (hiver, UTC+1 / été UTC+2 gérés via les dates choisies).
const parisWinter = (ds, hh, mm) => new Date(`${ds}T${String(hh - 1).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00Z`); // décembre/janvier : UTC+1
const parisSummer = (ds, hh, mm) => new Date(`${ds}T${String(hh - 2).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00Z`); // juillet : UTC+2

test("rotation : aucune ville répétée pendant 70 jours", () => {
  let d = "2026-12-27";
  const seen = new Set();
  for (let i = 0; i < 70; i++) {
    const name = cityForDate(d).name;
    assert.ok(!seen.has(name), `répétition de ${name} le ${d}`);
    seen.add(name);
    d = addDays(d, 1);
  }
  assert.ok(CITIES.length >= 70);
});

test("rotation : mélange grandes / moyennes / découvertes sur un cycle", () => {
  let d = "2027-01-01";
  const tiers = {};
  for (let i = 0; i < CITIES.length; i++) {
    const t = cityForDate(d).tier;
    tiers[t] = (tiers[t] || 0) + 1;
    d = addDays(d, 1);
  }
  assert.ok(tiers.grande >= 10 && tiers.moyenne >= 10 && tiers["découverte"] >= 10, JSON.stringify(tiers));
});

test("défi de lancement : Lyon le 27/12/2026, 3 métriques distinctes", () => {
  const c = challengeForDate("2026-12-27");
  assert.equal(c.city.name, "Lyon");
  assert.equal(c.metrics.length, 3);
  assert.equal(new Set(c.metrics).size, 3);
  for (let i = 0; i < 60; i++) {
    const m = metricsForDate(addDays("2027-01-01", i), cityForDate(addDays("2027-01-01", i)));
    assert.equal(new Set(m).size, 3);
  }
});

test("score : barèmes température / pluie / rafale", () => {
  const third = 100 / 3;
  assert.ok(Math.abs(scoreMetric("temp_max", 20, 20) - third) < 1e-9);
  assert.ok(Math.abs(scoreMetric("temp_max", 21, 20) - third * 0.75) < 1e-9);
  assert.ok(Math.abs(scoreMetric("temp_min", 5, 7) - third * 0.5) < 1e-9);
  assert.ok(Math.abs(scoreMetric("temp_15h", 10, 13) - third * 0.25) < 1e-9);
  assert.equal(scoreMetric("temp_max", 10, 20), 0);
  assert.ok(Math.abs(scoreMetric("rain_mm", 0, 0.5) - third) < 1e-9);
  assert.ok(Math.abs(scoreMetric("rain_mm", 3, 1) - third * 0.5) < 1e-9);
  assert.ok(Math.abs(scoreMetric("rain_mm", 0, 5) - third * 0.25) < 1e-9);
  assert.equal(scoreMetric("rain_mm", 0, 6), 0);
  assert.ok(Math.abs(scoreMetric("gust_kmh", 40, 45) - third) < 1e-9);
  assert.ok(Math.abs(scoreMetric("gust_kmh", 40, 55) - third * 0.5) < 1e-9);
  assert.ok(Math.abs(scoreMetric("gust_kmh", 40, 65) - third * 0.25) < 1e-9);
  assert.ok(Math.abs(scoreMetric("humidity_max", 80, 83) - third) < 1e-9);
  assert.ok(Math.abs(scoreMetric("sunshine_h", 5, 5.5) - third) < 1e-9);
});

test("score : total sur 100, chaque donnée un tiers", () => {
  const { total, detail } = scorePrediction(
    ["temp_max", "rain_mm", "gust_kmh"],
    { temp_max: 20, rain_mm: 0, gust_kmh: 40 },
    { temp_max: 20, rain_mm: 0, gust_kmh: 40 },
  );
  assert.equal(total, 100);
  assert.equal(detail.length, 3);
  const zero = scorePrediction(["temp_max", "rain_mm", "gust_kmh"], { temp_max: 0, rain_mm: 50, gust_kmh: 150 }, { temp_max: 30, rain_mm: 0, gust_kmh: 10 });
  assert.equal(zero.total, 0);
});

test("horaires Paris : révélation 20 h 30, fermeture 23 h, résultats 20 h 30", () => {
  const D = "2027-01-10"; // défi, veille = 2027-01-09
  assert.equal(challengeTiming(D, parisWinter("2027-01-09", 20, 29)).revealed, false);
  assert.equal(challengeTiming(D, parisWinter("2027-01-09", 20, 30)).open, true);
  assert.equal(challengeTiming(D, parisWinter("2027-01-09", 22, 59)).open, true);
  assert.equal(challengeTiming(D, parisWinter("2027-01-09", 23, 0)).open, false);
  assert.equal(challengeTiming(D, parisWinter("2027-01-10", 12, 0)).open, false);
  assert.equal(challengeTiming(D, parisWinter("2027-01-10", 20, 29)).resultsReady, false);
  assert.equal(challengeTiming(D, parisWinter("2027-01-10", 20, 30)).resultsReady, true);
  // Été (UTC+2) : mêmes heures murales
  assert.equal(challengeTiming("2027-07-10", parisSummer("2027-07-09", 20, 30)).open, true);
  assert.equal(challengeTiming("2027-07-10", parisSummer("2027-07-09", 23, 0)).open, false);
});

test("lancement : défi du 27/12/2026 jouable le 26/12 jusqu'à 23 h", () => {
  assert.equal(challengeTiming("2026-12-27", parisWinter("2026-12-26", 14, 30)).open, true);
  assert.equal(challengeTiming("2026-12-27", parisWinter("2026-12-26", 23, 0)).open, false);
  assert.equal(currentChallengeDate(parisWinter("2026-12-26", 14, 30)), "2026-12-27");
});

test("défi courant et derniers résultats selon l'heure", () => {
  assert.equal(currentChallengeDate(parisWinter("2027-01-10", 12, 0)), "2027-01-10");
  assert.equal(currentChallengeDate(parisWinter("2027-01-10", 21, 0)), "2027-01-11");
  assert.equal(currentChallengeDate(parisWinter("2027-01-10", 23, 30)), "2027-01-11");
  assert.equal(latestResultsDate(parisWinter("2027-01-10", 12, 0)), "2027-01-09");
  assert.equal(latestResultsDate(parisWinter("2027-01-10", 21, 0)), "2027-01-10");
  assert.equal(parisToday(new Date("2027-01-09T23:30:00Z")), "2027-01-10"); // 00 h 30 à Paris
});

test("semaine lundi-dimanche", () => {
  const w = weekDates("2026-12-27"); // dimanche
  assert.equal(w[0], "2026-12-21");
  assert.equal(w[6], "2026-12-27");
});
