'use strict';

// Zoekt wateren op naam in heel Nederland via Nominatim (de zoekmachine van
// OpenStreetMap). Gebruiksregels van Nominatim: max. 1 verzoek per seconde, een
// herkenbare User-Agent, en geen automatisch zoeken bij elke toetsaanslag. We
// wachten dus tussen verzoeken en cachen antwoorden.

const fetch = require('node-fetch');

const USER_AGENT = 'Visgids-NL/1.0 (hobbyproject; vis-kaart Nederland)';
const MIN_INTERVAL = 1100;      // ms tussen twee verzoeken
const TIMEOUT = 8000;           // ms; trage Nominatim breekt de zoekactie niet af
const TTL = 10 * 60 * 1000;     // antwoorden 10 minuten onthouden
const cache = new Map();        // zoekterm -> { tijd, data }
let volgendeSlot = 0;

// Houdt verzoeken minimaal MIN_INTERVAL uit elkaar (ook als er meerdere tegelijk komen).
function wacht() {
  const nu = Date.now();
  const start = Math.max(nu, volgendeSlot);
  volgendeSlot = start + MIN_INTERVAL;
  return new Promise(r => setTimeout(r, start - nu));
}

const WATERWEG_TYPES = new Set(['river', 'canal', 'stream', 'drain', 'ditch']);

// Alleen resultaten die een water zijn (meer/plas, rivier, kanaal, beek, sloot) en
// een way/relation zijn, zodat we ze met id bij Overpass kunnen ophalen.
function isWater(r) {
  if (r.osm_type !== 'way' && r.osm_type !== 'relation') return false;
  // Meren/plassen komen terug als water/lake (nieuw) of natural/water (oud).
  if (r.category === 'water') return r.type !== 'wastewater';
  if (r.category === 'natural') return r.type === 'water';
  if (r.category === 'waterway') return WATERWEG_TYPES.has(r.type);
  // Plassengebieden staan vaak als park/natuurgebied op de kaart (bv. "Vinkeveense
  // Plassen"). Dan beslist de naam; "\b" voorkomt dat "Meerssen" als meer telt.
  if ((r.category === 'leisure' || r.category === 'natural') && WATERNAAM.test(r.name || '')) return true;
  return false;
}

const WATERNAAM = /(plassen|plas|meer|wielen|wiel|poel|vaart|kanaal|gracht|diep|boezem|kolk)\b/i;

async function zoekNominatim(q) {
  const sleutel = q.toLowerCase();
  const hit = cache.get(sleutel);
  if (hit && Date.now() - hit.tijd < TTL) return hit.data;

  await wacht();
  const url = 'https://nominatim.openstreetmap.org/search?' + new URLSearchParams({
    q, countrycodes: 'nl', format: 'jsonv2', limit: '30', dedupe: '1', 'accept-language': 'nl',
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT);
  let res;
  try {
    res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new Error(`Nominatim-fout: HTTP ${res.status}`);

  const data = (await res.json()).filter(isWater).map(r => ({
    osm_id: `${r.osm_type}/${r.osm_id}`,
    naam: r.name || String(r.display_name || '').split(',')[0],
    lat: Number(r.lat),
    lng: Number(r.lon),
    waterway: r.category === 'waterway' ? r.type : null, // river | canal | stream | drain | ditch
  }));
  cache.set(sleutel, { tijd: Date.now(), data });
  return data;
}

module.exports = { zoekNominatim };
