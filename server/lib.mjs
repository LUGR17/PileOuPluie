// Logique pure de PileOuPluie : villes, rotation, métriques, score, dates Paris.

// [nom, région, latitude, longitude, taille, indice géographique]
const RAW_CITIES = [
  ["Paris","Île-de-France",48.8566,2.3522,"grande","Capitale traversée par la Seine, au cœur d'un bassin sédimentaire."],
  ["Lyon","Auvergne-Rhône-Alpes",45.764,4.8357,"grande","Au confluent du Rhône et de la Saône, entre collines."],
  ["Marseille","Provence-Alpes-Côte d'Azur",43.2965,5.3698,"grande","Port méditerranéen adossé à des collines calcaires."],
  ["Toulouse","Occitanie",43.6047,1.4442,"grande","Sur la Garonne, entre Atlantique et Méditerranée."],
  ["Nice","Provence-Alpes-Côte d'Azur",43.695,7.271,"grande","Baie des Anges, Alpes toutes proches de la mer."],
  ["Nantes","Pays de la Loire",47.2184,-1.5536,"grande","Sur la Loire, à une cinquantaine de kilomètres de l'océan."],
  ["Montpellier","Occitanie",43.6108,3.8767,"grande","Près de la Méditerranée, entre garrigue et étangs."],
  ["Strasbourg","Grand Est",48.5734,7.7521,"grande","Dans la plaine du Rhin, face à l'Allemagne."],
  ["Bordeaux","Nouvelle-Aquitaine",44.8378,-0.5792,"grande","Port de la Garonne, proche de l'estuaire de la Gironde."],
  ["Lille","Hauts-de-France",50.6292,3.0573,"grande","Plaine du Nord, proche de la frontière belge."],
  ["Rennes","Bretagne",48.1173,-1.6778,"grande","Capitale bretonne, à l'intérieur des terres."],
  ["Reims","Grand Est",49.2583,4.0317,"grande","Au pied de la Montagne de Reims et de ses vignes."],
  ["Toulon","Provence-Alpes-Côte d'Azur",43.1242,5.928,"grande","Rade méditerranéenne abritée par le mont Faron."],
  ["Grenoble","Auvergne-Rhône-Alpes",45.1885,5.7245,"grande","Cuvette alpine au confluent de l'Isère et du Drac."],
  ["Dijon","Bourgogne-Franche-Comté",47.322,5.0415,"grande","Entre plaine de Saône et premiers coteaux bourguignons."],
  ["Angers","Pays de la Loire",47.4784,-0.5632,"grande","Sur la Maine, aux portes du Val de Loire."],
  ["Nîmes","Occitanie",43.8367,4.3601,"grande","Entre Cévennes et Camargue, sous influence méditerranéenne."],
  ["Clermont-Ferrand","Auvergne-Rhône-Alpes",45.7772,3.087,"grande","Au pied de la chaîne des Puys, volcans endormis."],
  ["Le Havre","Normandie",49.4944,0.1079,"grande","Port de l'estuaire de la Seine, face à la Manche."],
  ["Amiens","Hauts-de-France",49.8941,2.2958,"moyenne","Sur la Somme, au milieu de ses hortillonnages."],
  ["Limoges","Nouvelle-Aquitaine",45.8336,1.2611,"moyenne","Sur la Vienne, aux portes du Massif central."],
  ["Tours","Centre-Val de Loire",47.3941,0.6848,"moyenne","Entre Loire et Cher, cœur des châteaux de la Loire."],
  ["Aix-en-Provence","Provence-Alpes-Côte d'Azur",43.5297,5.4474,"moyenne","Au pied de la montagne Sainte-Victoire."],
  ["Brest","Bretagne",48.3904,-4.4861,"moyenne","Rade immense à la pointe ouest de la Bretagne."],
  ["Perpignan","Occitanie",42.6887,2.8948,"moyenne","Plaine du Roussillon, entre Pyrénées et Méditerranée."],
  ["Orléans","Centre-Val de Loire",47.9029,1.9039,"moyenne","Boucle nord de la Loire, en lisière de la Beauce."],
  ["Rouen","Normandie",49.4432,1.0993,"moyenne","Méandre de la Seine, entre collines crayeuses."],
  ["Caen","Normandie",49.1829,-0.3707,"moyenne","Plaine normande, à une quinzaine de kilomètres de la mer."],
  ["Nancy","Grand Est",48.6921,6.1844,"moyenne","Sur la Meurthe, au pied du plateau lorrain."],
  ["Metz","Grand Est",49.1193,6.1757,"moyenne","Au confluent de la Moselle et de la Seille."],
  ["Besançon","Bourgogne-Franche-Comté",47.2378,6.0241,"moyenne","Boucle du Doubs, aux portes du Jura."],
  ["Poitiers","Nouvelle-Aquitaine",46.5802,0.3402,"moyenne","Éperon entre Clain et Boivre, seuil du Poitou."],
  ["La Rochelle","Nouvelle-Aquitaine",46.1603,-1.1511,"moyenne","Port atlantique face aux îles de Ré et d'Oléron."],
  ["Avignon","Provence-Alpes-Côte d'Azur",43.9493,4.8055,"moyenne","Sur le Rhône, face au fort Saint-André."],
  ["Béziers","Occitanie",43.3442,3.2158,"moyenne","Colline sur l'Orb, près du canal du Midi."],
  ["Pau","Nouvelle-Aquitaine",43.2951,-0.3708,"moyenne","Balcon face à la chaîne des Pyrénées."],
  ["Annecy","Auvergne-Rhône-Alpes",45.8992,6.1294,"moyenne","Au bord de son lac, entre Bauges et Bornes."],
  ["Chambéry","Auvergne-Rhône-Alpes",45.5646,5.9178,"moyenne","Entre lac du Bourget et massif des Bauges."],
  ["Bayonne","Nouvelle-Aquitaine",43.4929,-1.4748,"moyenne","Au confluent de la Nive et de l'Adour, près de l'océan."],
  ["Lorient","Bretagne",47.7483,-3.3703,"moyenne","Rade bretonne ouverte sur l'Atlantique."],
  ["Quimper","Bretagne",47.9975,-4.0979,"moyenne","Au fond d'un estuaire, entre Cornouaille et mer."],
  ["Valence","Auvergne-Rhône-Alpes",44.9334,4.8924,"moyenne","Terrasse du Rhône, porte du Midi."],
  ["Colmar","Grand Est",48.0794,7.3585,"moyenne","Plaine d'Alsace, au pied des Vosges et de ses vignes."],
  ["Bourges","Centre-Val de Loire",47.081,2.3988,"moyenne","Au centre géographique de la France, entre marais et plaines."],
  ["Chartres","Centre-Val de Loire",48.4439,1.489,"moyenne","Sur l'Eure, au milieu des blés de la Beauce."],
  ["Auxerre","Bourgogne-Franche-Comté",47.7982,3.5672,"moyenne","Sur l'Yonne, aux portes de la Bourgogne viticole."],
  ["Montauban","Occitanie",44.0176,1.3558,"moyenne","Sur le Tarn, entre Quercy et plaine toulousaine."],
  ["Carcassonne","Occitanie",43.213,2.3491,"moyenne","Entre Montagne Noire et Corbières, sur l'Aude."],
  ["Albi","Occitanie",43.9298,2.148,"moyenne","Sur le Tarn, brique rouge et collines du Ségala."],
  ["Gap","Provence-Alpes-Côte d'Azur",44.5596,6.0796,"découverte","Préfecture alpine entre Dévoluy et Écrins."],
  ["Aurillac","Auvergne-Rhône-Alpes",44.9308,2.4448,"découverte","Cuvette du Cantal, au pied des monts volcaniques."],
  ["Mende","Occitanie",44.5176,3.5011,"découverte","Sur le Lot, entre Causse et Margeride."],
  ["Rodez","Occitanie",44.35,2.5736,"découverte","Sur un piton du Causse, au-dessus de l'Aveyron."],
  ["Foix","Occitanie",42.9645,1.6053,"découverte","Au pied des Pyrénées ariégeoises, sur l'Ariège."],
  ["Digne-les-Bains","Provence-Alpes-Côte d'Azur",44.0922,6.2358,"découverte","Vallée de la Bléone, Alpes de Haute-Provence."],
  ["Briançon","Provence-Alpes-Côte d'Azur",44.8967,6.6347,"découverte","Une des plus hautes villes de France, au cœur des Alpes."],
  ["Saint-Malo","Bretagne",48.6493,-2.0257,"découverte","Cité corsaire face aux marées de la Manche."],
  ["Dieppe","Normandie",49.9225,1.0776,"découverte","Port entre falaises de craie de la Côte d'Albâtre."],
  ["Cherbourg-en-Cotentin","Normandie",49.6829,-1.6222,"découverte","Rade artificielle à la pointe du Cotentin."],
  ["Vannes","Bretagne",47.6582,-2.7603,"découverte","Au fond du golfe du Morbihan."],
  ["Concarneau","Bretagne",47.8757,-3.9183,"découverte","Ville close de pêche, côte sud bretonne."],
  ["Saint-Nazaire","Pays de la Loire",47.2735,-2.2138,"découverte","Embouchure de la Loire, face à l'Atlantique."],
  ["Les Sables-d'Olonne","Pays de la Loire",46.4972,-1.7831,"découverte","Baie vendéenne ouverte sur l'océan."],
  ["Royan","Nouvelle-Aquitaine",45.6231,-1.0431,"découverte","Estuaire de la Gironde, côte de Beauté."],
  ["Biarritz","Nouvelle-Aquitaine",43.4832,-1.5586,"découverte","Côte basque, houle de l'Atlantique."],
  ["Collioure","Occitanie",42.526,3.0831,"découverte","Port catalan entre Albères et Méditerranée."],
  ["Sète","Occitanie",43.4073,3.6938,"découverte","Entre étang de Thau et Méditerranée, mont Saint-Clair."],
  ["Arles","Provence-Alpes-Côte d'Azur",43.6768,4.6278,"découverte","Porte de la Camargue, sur le Rhône."],
  ["Fréjus","Provence-Alpes-Côte d'Azur",43.4332,6.737,"découverte","Entre Esterel rouge et Méditerranée."],
  ["Menton","Provence-Alpes-Côte d'Azur",43.7745,7.4975,"découverte","Dernière ville avant l'Italie, microclimat doux."],
  ["Thonon-les-Bains","Auvergne-Rhône-Alpes",46.3709,6.4794,"découverte","Rive sud du lac Léman, face à la Suisse."],
  ["Albertville","Auvergne-Rhône-Alpes",45.6755,6.3927,"découverte","Carrefour des vallées de Tarentaise et Beaufortain."],
  ["Le Puy-en-Velay","Auvergne-Rhône-Alpes",45.0437,3.8847,"découverte","Dentelles volcaniques et pitons de basalte."],
  ["Vichy","Auvergne-Rhône-Alpes",46.1278,3.4264,"découverte","Sur l'Allier, ville d'eaux de la Limagne."],
  ["Nevers","Bourgogne-Franche-Comté",46.9909,3.1628,"découverte","Au confluent de la Loire et de la Nièvre."],
  ["Mâcon","Bourgogne-Franche-Comté",46.3069,4.8314,"découverte","Sur la Saône, entre Bourgogne et Beaujolais."],
  ["Épinal","Grand Est",48.1744,6.4507,"découverte","Sur la Moselle, aux portes des Vosges."],
  ["Verdun","Grand Est",49.1599,5.3825,"découverte","Sur la Meuse, collines de Lorraine."],
  ["Charleville-Mézières","Grand Est",49.773,4.7186,"découverte","Boucle de la Meuse, aux portes des Ardennes."],
  ["Beauvais","Hauts-de-France",49.4295,2.0819,"découverte","Plaine picarde, sur le Thérain."],
  ["Arras","Hauts-de-France",50.291,2.7775,"découverte","Plaine de l'Artois, sur la Scarpe."],
  ["Dunkerque","Hauts-de-France",51.0344,2.3768,"découverte","Port de la mer du Nord, dunes flamandes."],
  ["Calais","Hauts-de-France",50.9513,1.8587,"découverte","Face aux falaises anglaises, pas de Calais."],
  ["Châteauroux","Centre-Val de Loire",46.8114,1.6916,"découverte","Plaine de Champagne berrichonne, sur l'Indre."],
  ["Blois","Centre-Val de Loire",47.5861,1.3359,"découverte","Amphithéâtre sur la Loire."],
  ["Saint-Étienne","Auvergne-Rhône-Alpes",45.4397,4.3872,"moyenne","Entre Pilat et monts du Forez, altitude moyenne."],
  ["Ajaccio","Corse",41.9192,8.7386,"découverte","Golfe corse face aux îles Sanguinaires."],
  ["Bastia","Corse",42.6973,9.4509,"découverte","Cap Corse et mer Tyrrhénienne."],
];

export const CITIES = RAW_CITIES.map(([name, region, lat, lon, tier, clue]) => ({ name, region, lat, lon, tier, clue }));

export const METRICS = {
  temp_max: { label: "Température maximale", unit: "°C", min: -20, max: 50, step: 0.5, scale: [[0,100],[1,75],[2,50],[3,25]] },
  temp_min: { label: "Température minimale", unit: "°C", min: -25, max: 35, step: 0.5, scale: [[0,100],[1,75],[2,50],[3,25]] },
  temp_15h: { label: "Température à 15 h", unit: "°C", min: -20, max: 50, step: 0.5, scale: [[0,100],[1,75],[2,50],[3,25]] },
  rain_mm: { label: "Pluie totale (0 h–20 h)", unit: "mm", min: 0, max: 150, step: 0.5, scale: [[0.5,100],[1,75],[2,50],[5,25]] },
  gust_kmh: { label: "Rafale maximale", unit: "km/h", min: 0, max: 200, step: 1, scale: [[5,100],[10,75],[15,50],[25,25]] },
  humidity_max: { label: "Humidité maximale", unit: "%", min: 0, max: 100, step: 1, scale: [[3,100],[7,75],[12,50],[20,25]] },
  sunshine_h: { label: "Ensoleillement (0 h–20 h)", unit: "h", min: 0, max: 16, step: 0.5, scale: [[0.5,100],[1,75],[2,50],[3.5,25]] },
};

export function scoreMetric(metric, guess, actual) {
  const def = METRICS[metric];
  if (!def || !Number.isFinite(guess) || !Number.isFinite(actual)) return 0;
  const diff = Math.abs(guess - actual);
  for (const [threshold, pct] of def.scale) {
    if (diff <= threshold + 1e-9) return (pct / 100) * (100 / 3);
  }
  return 0;
}

export function scorePrediction(metrics, guesses, actuals) {
  const detail = metrics.map((metric) => {
    const guess = guesses?.[metric];
    const actual = actuals?.[metric];
    const points = scoreMetric(metric, guess, actual);
    return { metric, guess: guess ?? null, actual: actual ?? null, diff: Number.isFinite(guess) && Number.isFinite(actual) ? Math.round(Math.abs(guess - actual) * 100) / 100 : null, points: Math.round(points * 100) / 100 };
  });
  const total = Math.round(detail.reduce((s, d) => s + d.points, 0) * 10) / 10;
  return { total: Math.min(100, total), detail };
}

// ---------- Dates Europe/Paris ----------
const parisFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

export function parisParts(date = new Date()) {
  const parts = Object.fromEntries(parisFmt.formatToParts(date).filter(p => p.type !== "literal").map(p => [p.type, Number(p.value)]));
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour, minute: parts.minute, second: parts.second };
}

export const pad = (n) => String(n).padStart(2, "0");
export const dateStr = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

export function parisToday(now = new Date()) {
  const p = parisParts(now);
  return dateStr(p.year, p.month, p.day);
}

export function addDays(ds, n) {
  const [y, m, d] = ds.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return dateStr(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

export function dayNumber(ds) {
  const [y, m, d] = ds.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

// Minutes écoulées dans la journée parisienne
export function parisMinutes(now = new Date()) {
  const p = parisParts(now);
  return p.hour * 60 + p.minute + p.second / 60;
}

export const LAUNCH_DATE = "2026-12-27"; // jouable dès le 26/12 pour le lancement

// État temporel d'un défi (date D) à l'instant now.
export function challengeTiming(ds, now = new Date()) {
  const today = parisToday(now);
  const mins = parisMinutes(now);
  const revealDay = addDays(ds, -1);
  let revealed, open;
  if (ds === LAUNCH_DATE && today === "2026-12-26") {
    revealed = true; open = mins < 23 * 60;
  } else if (today < revealDay) {
    revealed = false; open = false;
  } else if (today === revealDay) {
    revealed = mins >= 20 * 60 + 30;
    open = revealed && mins < 23 * 60;
  } else {
    revealed = true; open = false;
  }
  const resultsReady = today > ds || (today === ds && mins >= 20 * 60 + 30);
  return { revealed, open, resultsReady, closesAt: `${revealDay} 23:00`, revealsAt: ds === LAUNCH_DATE ? "2026-12-26 (lancement)" : `${revealDay} 20:30`, resultsAt: `${ds} 20:30` };
}

// Défi principal à afficher + date des derniers résultats.
export function currentChallengeDate(now = new Date()) {
  const today = parisToday(now);
  const mins = parisMinutes(now);
  if (today === "2026-12-26" && mins < 23 * 60) return LAUNCH_DATE; // lancement
  if (mins >= 20 * 60 + 30) return addDays(today, 1); // révélé le soir (ouvert jusqu'à 23 h, puis fermé)
  return today; // en journée : défi du jour, résultats à 20 h 30
}

export function latestResultsDate(now = new Date()) {
  const today = parisToday(now);
  const mins = parisMinutes(now);
  return mins >= 20 * 60 + 30 ? today : addDays(today, -1);
}

// ---------- Rotation des villes ----------
// Pas premier avec le nombre de villes => aucune répétition avant un cycle complet.
const STEP = 37;
function gcd(a, b) { return b ? gcd(b, a % b) : a; }
// Offset calé pour que le 27/12/2026 tombe sur Lyon (continuité avec le prototype).
const LYON_INDEX = CITIES.findIndex(c => c.name === "Lyon");
const OFFSET = ((LYON_INDEX - dayNumber(LAUNCH_DATE) * STEP) % CITIES.length + CITIES.length) % CITIES.length;

export function cityForDate(ds) {
  const n = CITIES.length;
  let step = STEP;
  while (gcd(step, n) !== 1) step += 1;
  const idx = (((dayNumber(ds) * step + OFFSET) % n) + n) % n;
  return CITIES[idx];
}

// ---------- Choix des 3 métriques ----------
function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  let s = seed || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

export function metricsForDate(ds, city) {
  const month = Number(ds.slice(5, 7));
  const winter = month === 12 || month <= 2;
  const summer = month >= 6 && month <= 8;
  const coastal = /mer|océan|Manche|Atlantique|Méditerranée|golfe|rade|baie|port/i.test(city.clue);
  const weights = {
    temp_max: summer ? 5 : winter ? 2 : 4,
    temp_min: winter ? 5 : summer ? 2 : 3,
    temp_15h: 3,
    rain_mm: winter ? 5 : summer ? 2 : 4,
    gust_kmh: coastal ? 5 : 3,
    humidity_max: winter ? 4 : 2,
    sunshine_h: summer ? 5 : winter ? 1 : 3,
  };
  const rand = rng(hashSeed(ds + "|" + city.name));
  const pool = Object.entries(weights).map(([metric, w]) => ({ metric, key: Math.pow(rand(), 1 / w) }));
  pool.sort((a, b) => b.key - a.key);
  return pool.slice(0, 3).map(p => p.metric);
}

export function challengeForDate(ds) {
  const city = cityForDate(ds);
  return { date: ds, city, metrics: metricsForDate(ds, city) };
}

// Semaine ISO (lundi) contenant ds : retourne les 7 dates.
export function weekDates(ds) {
  const [y, m, d] = ds.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 dimanche
  const monday = addDays(ds, -((dow + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}
