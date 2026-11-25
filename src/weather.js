'use strict';

// Live weer via Open-Meteo (gratis, geen API-key). Vertaalt de actuele
// condities naar een kans-modifier en een geschatte watertemperatuur.
// Watertemperatuur wordt benaderd uit luchttemperatuur + seizoen — het is
// nadrukkelijk een schatting, geen meting.

const fetch = require('node-fetch');

const cache = new Map(); // sleutel -> { tijd, data }
const TTL = 1000 * 60 * 30; // 30 minuten
const TIMEOUT_MS = 4000;    // max wachttijd op Open-Meteo; anders zonder weer verder

function schatWatertemp(luchttemp, maand) {
  // Water volgt de lucht vertraagd en gedempt. Ruwe benadering:
  // water ~ gemiddelde van lucht en een seizoensbasis.
  const seizoensbasis = [3, 3, 5, 9, 13, 17, 20, 20, 17, 13, 8, 5][maand - 1];
  return Math.round(((luchttemp + seizoensbasis) / 2) * 10) / 10;
}

// Geeft een modifier {-1, 0, +1} en uitleg op basis van condities.
function kansModifier(w) {
  const redenen = [];
  let score = 0;

  if (w.watertemp_schatting >= 12 && w.watertemp_schatting <= 22) {
    score += 1; redenen.push('aangename watertemperatuur');
  } else if (w.watertemp_schatting < 5) {
    score -= 1; redenen.push('koud water — vis is traag');
  } else if (w.watertemp_schatting > 26) {
    score -= 1; redenen.push('warm water — minder zuurstof');
  }

  // Bewolking en lichte wind helpen roofvis; felle zon en harde wind hinderen.
  if (w.bewolking >= 40 && w.bewolking <= 90) { score += 1; redenen.push('gunstige bewolking'); }
  if (w.windsnelheid > 35) { score -= 1; redenen.push('harde wind'); }
  if (w.neerslag > 5) { score -= 1; redenen.push('veel neerslag'); }

  let label = 'neutraal';
  if (score >= 1) label = 'gunstig';
  if (score <= -1) label = 'ongunstig';
  return { score: Math.max(-1, Math.min(1, score)), label, redenen };
}

async function getWeather(lat, lng) {
  const key = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  const hit = cache.get(key);
  if (hit && (Date.now() - hit.tijd) < TTL) return hit.data;

  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}`
    + `&current=temperature_2m,cloud_cover,wind_speed_10m,precipitation,weather_code`
    + `&timezone=Europe%2FAmsterdam`;

  // Harde timeout: hangt Open-Meteo, dan breken we af en gaat de detailweergave
  // zonder weer-blok verder (de aanroeper vangt de fout op). Voorkomt lange laadtijd.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res;
  try {
    res = await fetch(url, { signal: controller.signal });
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`Open-Meteo reageert niet binnen ${TIMEOUT_MS} ms`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new Error(`Open-Meteo-fout: HTTP ${res.status}`);
  const json = await res.json();
  const c = json.current || {};
  const maand = new Date().getMonth() + 1;

  const data = {
    luchttemp: c.temperature_2m,
    bewolking: c.cloud_cover,
    windsnelheid: c.wind_speed_10m,
    neerslag: c.precipitation,
    weercode: c.weather_code,
    watertemp_schatting: schatWatertemp(c.temperature_2m, maand),
    bron: 'Open-Meteo (luchtdata); watertemperatuur is een schatting',
  };
  data.modifier = kansModifier(data);

  cache.set(key, { tijd: Date.now(), data });
  return data;
}

module.exports = { getWeather, schatWatertemp, kansModifier };
