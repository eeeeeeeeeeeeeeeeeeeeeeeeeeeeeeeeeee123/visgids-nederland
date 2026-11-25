'use strict';

// Haalt wateren op via PDOK (Publieke Dienstverlening Op de Kaart), de
// waterdatabank van de Nederlandse overheid (TOP10NL). Altijd beschikbaar,
// geen rate-limits, en met typewater + breedteklasse als metadata.
// Resultaten worden in SQLite gecachet per "tegel" (bbox-blok).

const fetch = require('node-fetch');
const { db, tx } = require('./db');
const { groepeer } = require('./groeperen');

const PDOK_BASE = 'https://api.pdok.nl/kadaster/brt-top10nl/ogc/v1/collections';
const PDOK_VLAK = `${PDOK_BASE}/waterdeel_vlak/items`;
const PDOK_LIJN = `${PDOK_BASE}/waterdeel_lijn/items`;
const USER_AGENT = 'Visgids-NL/1.0 (hobbyproject; vis-kaart Nederland)';
const FETCH_TIMEOUT = 15000; // ms
const MIN_OPPERVLAKTE = 500; // m²: naamloze wateren kleiner dan dit tonen we niet
const TILE = 0.05;           // tegelgrootte in graden (~5 km)
const TILE_TTL = 1000 * 60 * 60 * 24 * 90; // 90 dagen (PDOK-data verandert zelden)
const MAX_PER_TILE = 5000;   // veiligheidsgrens per tegel

const PROVINCIES = [
  ['Groningen', 53.22, 6.77], ['Friesland', 53.10, 5.79], ['Drenthe', 52.86, 6.62],
  ['Overijssel', 52.44, 6.43], ['Flevoland', 52.53, 5.60], ['Gelderland', 52.05, 5.87],
  ['Utrecht', 52.08, 5.16], ['Noord-Holland', 52.60, 4.86], ['Zuid-Holland', 51.98, 4.46],
  ['Zeeland', 51.49, 3.85], ['Noord-Brabant', 51.56, 5.18], ['Limburg', 51.21, 5.93],
];

function provincieVoor(lat, lng) {
  let best = null, bestD = Infinity;
  for (const [naam, plat, plng] of PROVINCIES) {
    const d = (lat - plat) ** 2 + (lng - plng) ** 2;
    if (d < bestD) { bestD = d; best = naam; }
  }
  return best;
}

// ---- Type-herkenning ----
// Accepteert zowel PDOK-properties (typewater, breedteklasse, naamnl) als
// legacy OSM-tags (waterway, water, name) — die laatste voor Nominatim-resultaten.
function bepaalType(props, oppervlakte = null) {
  const tw = props.typewater;
  if (tw) {
    if (tw === 'zee' || tw.startsWith('droogvallend')) return null;
    const n = (props.naamnl || props.naamfries || '').toLowerCase();
    if (tw === 'meer, plas') {
      if (n) {
        const bevat = (...ks) => ks.some(k => n.includes(k));
        if (bevat('vijver', 'poel', 'dobbe', 'pingo')) return 'pond';
        if (bevat(' ven', 'ven ')) return 'pond';
      }
      if (oppervlakte != null && oppervlakte < 5000) return 'pond';
      return 'lake';
    }
    // typewater === 'waterloop' of andere
    if (n) {
      const bevat = (...ks) => ks.some(k => n.includes(k));
      if (bevat('beek', 'stroom', 'spreng', 'loop')) return 'stream';
      if (bevat('kanaal', 'vaart', 'gracht', 'wetering', 'sloot', 'singel', 'tocht',
                'diep', 'maar', 'boezem', 'kil', 'haven', 'feart')) return 'canal';
      if (bevat('rivier')) return 'river';
      if (bevat('meer', 'plas', 'wiel', 'kolk', 'wijde', ' hop', 'brekken',
                'gat', 'put', 'kreek')) return 'lake';
      if (bevat('vijver', 'poel', 'dobbe', 'pingo')) return 'pond';
      if (bevat(' ven', 'ven ')) return 'pond';
    }
    const br = props.breedteklasse || '';
    if (br.includes('0,5 - 3') || br.includes('< 0,5')) return 'stream';
    if (br.includes('> 50')) return 'river';
    return 'canal';
  }

  // Legacy pad: OSM-tags (Nominatim-resultaten)
  if (props.waterway === 'river') return 'river';
  if (props.waterway === 'canal') return 'canal';
  if (props.waterway === 'stream') return 'stream';
  const w = props.water;
  if (w === 'pond') return 'pond';
  if (w === 'river') return 'river';
  if (w === 'canal') return 'canal';
  if (w === 'lake' || w === 'reservoir' || w === 'oxbow') return 'lake';
  const n = (props.name || '').toLowerCase();
  if (n) {
    const bevat = (...ks) => ks.some(k => n.includes(k));
    if (bevat('beek', 'stroom', 'spreng', 'loop')) return 'stream';
    if (bevat('kanaal', 'vaart', 'gracht', 'wetering', 'sloot', 'singel', 'tocht',
              'diep', 'maar', 'boezem', 'kil', 'haven', 'feart')) return 'canal';
    if (bevat('rivier')) return 'river';
    if (bevat('poel', ' ven', 'ven ', 'vijver', 'dobbe', 'pingo')) return 'pond';
    if (bevat('meer', 'plas', 'wiel', 'kolk', 'wijde', ' hop', 'brekken',
              'gat', 'put', 'kreek')) return 'lake';
  }
  if (oppervlakte != null && oppervlakte < 5000) return 'pond';
  return 'lake';
}

// ---- Geometrie-hulpfuncties ----

const M_PER_GRAAD = 111195;

function ringOppervlakte(ring) {
  if (ring.length < 4) return 0;
  const o = ring[0];
  const kx = M_PER_GRAAD * Math.cos(o.lat * Math.PI / 180);
  let som = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = (ring[i].lon - o.lon) * kx, yi = (ring[i].lat - o.lat) * M_PER_GRAAD;
    const xj = (ring[j].lon - o.lon) * kx, yj = (ring[j].lat - o.lat) * M_PER_GRAAD;
    som += xj * yi - xi * yj;
  }
  return Math.abs(som) / 2;
}

function polygoonOppervlakte(geom) {
  if (!geom) return null;
  const bereken = (ringen) => {
    let opp = ringOppervlakte(ringen[0].map(([lon, lat]) => ({ lat, lon })));
    for (let i = 1; i < ringen.length; i++)
      opp -= ringOppervlakte(ringen[i].map(([lon, lat]) => ({ lat, lon })));
    return Math.abs(opp);
  };
  if (geom.type === 'Polygon') return bereken(geom.coordinates);
  if (geom.type === 'MultiPolygon')
    return geom.coordinates.reduce((s, poly) => s + bereken(poly), 0);
  return null;
}

function centroid(geom) {
  if (!geom) return null;
  let coords;
  if (geom.type === 'Polygon') coords = geom.coordinates[0];
  else if (geom.type === 'MultiPolygon') coords = geom.coordinates[0][0];
  else if (geom.type === 'LineString') coords = geom.coordinates;
  else if (geom.type === 'MultiLineString') coords = geom.coordinates[0];
  else return null;
  if (!coords || !coords.length) return null;
  let sLat = 0, sLng = 0;
  for (const [lng, lat] of coords) { sLat += lat; sLng += lng; }
  return { lat: sLat / coords.length, lng: sLng / coords.length };
}

// ---- PDOK-fetching ----

async function pdokFetch(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`PDOK-fout: HTTP ${res.status}`);
    return await res.json();
  } finally { clearTimeout(timer); }
}

async function queryPDOK(south, west, north, east) {
  const bbox = `${west},${south},${east},${north}`;
  const features = [];

  // Watervlakken (meren, plassen, brede kanalen, rivieren)
  let url = `${PDOK_VLAK}?limit=1000&bbox=${bbox}&f=json`;
  while (url && features.length < MAX_PER_TILE) {
    const json = await pdokFetch(url);
    features.push(...(json.features || []));
    const next = (json.links || []).find(l => l.rel === 'next');
    url = next ? next.href : null;
  }

  // Waterlijnen (smalle beken, sloten) — alleen die met naam
  url = `${PDOK_LIJN}?limit=1000&bbox=${bbox}&f=json`;
  while (url && features.length < MAX_PER_TILE) {
    const json = await pdokFetch(url);
    for (const f of json.features || []) {
      if (f.properties.naamnl || f.properties.naamfries) features.push(f);
    }
    const next = (json.links || []).find(l => l.rel === 'next');
    url = next ? next.href : null;
  }

  return features;
}

// ---- Database-opslag ----

const INSERT_SQL = `
  INSERT INTO waters (osm_id, naam, type, lat, lng, provincie, oppervlakte, opp_exact, laatst_gecachet)
  VALUES (@osm_id, @naam, @type, @lat, @lng, @provincie, @oppervlakte, @opp_exact, @ts)
  ON CONFLICT(osm_id) DO UPDATE SET
    naam=excluded.naam, type=excluded.type, lat=excluded.lat, lng=excluded.lng,
    provincie=excluded.provincie, oppervlakte=excluded.oppervlakte,
    opp_exact=excluded.opp_exact, laatst_gecachet=excluded.laatst_gecachet
`;

function bewaarFeature(ins, feature, now) {
  const props = feature.properties;
  const geom = feature.geometry;
  const c = centroid(geom);
  if (!c) return;

  const naam = props.naamnl || props.naamfries || null;
  const opp = polygoonOppervlakte(geom);
  const type = bepaalType(props, opp);
  if (!type) return; // skip zee, droogvallend

  const isStilstaand = type === 'lake' || type === 'pond';
  ins.run({
    osm_id: `pdok/${props.lokaal_id}`,
    naam,
    type,
    lat: c.lat,
    lng: c.lng,
    provincie: provincieVoor(c.lat, c.lng),
    oppervlakte: isStilstaand && opp ? Math.round(opp) : null,
    opp_exact: isStilstaand && opp ? 1 : 0,
    ts: now,
  });
}

// ---- Tegelcache ----

function tileKeys(south, west, north, east) {
  const keys = [];
  const s = Math.floor(south / TILE) * TILE;
  const w = Math.floor(west / TILE) * TILE;
  for (let lat = s; lat < north; lat += TILE) {
    for (let lng = w; lng < east; lng += TILE) {
      keys.push({
        key: `${lat.toFixed(3)},${lng.toFixed(3)}`,
        south: lat, west: lng, north: lat + TILE, east: lng + TILE,
      });
    }
  }
  return keys;
}

function tileVers(key) {
  const row = db.prepare('SELECT opgehaald_op FROM fetched_tiles WHERE tile_key = ?').get(key);
  return row && (Date.now() - row.opgehaald_op) < TILE_TTL;
}

async function fetchTile(tile) {
  const features = await queryPDOK(tile.south, tile.west, tile.north, tile.east);
  const ins = db.prepare(INSERT_SQL);
  const now = Date.now();
  tx(() => {
    for (const f of features) bewaarFeature(ins, f, now);
    db.prepare('INSERT OR REPLACE INTO fetched_tiles (tile_key, opgehaald_op) VALUES (?, ?)')
      .run(tile.key, now);
  });
}

const slaap = (ms) => new Promise(r => setTimeout(r, ms));

async function getWaters(south, west, north, east) {
  const tiles = tileKeys(south, west, north, east);
  let nieuweCalls = 0;
  let fout = null;
  for (const tile of tiles) {
    if (tileVers(tile.key)) continue;
    if (nieuweCalls >= 12) break;
    if (nieuweCalls > 0) await slaap(100); // PDOK is snel, kort wachtje is genoeg
    try {
      await fetchTile(tile);
      nieuweCalls++;
    } catch (e) {
      fout = e;
      break;
    }
  }

  const ruw = db.prepare(`
    SELECT osm_id, naam, type, lat, lng, provincie, oppervlakte FROM (
      SELECT *, ROW_NUMBER() OVER (
        PARTITION BY COALESCE(naam, ''), type, CAST(lat * 100 AS INTEGER), CAST(lng * 60 AS INTEGER)
        ORDER BY osm_id
      ) AS rn
      FROM waters
      WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?
        AND (naam IS NOT NULL OR oppervlakte IS NULL OR oppervlakte >= ?)
    )
    WHERE naam IS NOT NULL OR type IN ('lake', 'pond') OR rn = 1
    LIMIT 30000
  `).all(south, north, west, east, MIN_OPPERVLAKTE);

  const rows = groepeer(ruw)
    .sort((a, b) => (a.naam ? 0 : 1) - (b.naam ? 0 : 1) || (b.oppervlakte || 0) - (a.oppervlakte || 0))
    .slice(0, 2000);

  if (fout && rows.length === 0) throw fout;
  const resterend = tiles.filter(t => !tileVers(t.key)).length;
  return { rows, resterend };
}

// Haalt wateren rond een locatie op (voor als Nominatim een water vindt dat
// nog niet in onze cache zit). Laadt de PDOK-tegel en zoekt op naam.
async function haalWaterOpLocatie(naam, lat, lng) {
  if (!naam || lat == null || lng == null) return null;
  const tile = tileKeys(lat - 0.025, lng - 0.025, lat + 0.025, lng + 0.025)[0];
  if (tile && !tileVers(tile.key)) {
    try { await fetchTile(tile); } catch (_) { /* best effort */ }
  }
  return db.prepare(
    'SELECT osm_id, naam, type, lat, lng, provincie, oppervlakte FROM waters WHERE naam IS NOT NULL AND lower(naam) = ? ORDER BY ABS(lat - ?) + ABS(lng - ?) LIMIT 1'
  ).get(naam.toLowerCase(), lat, lng) || null;
}

// Legacy-functie: zoekt op osm_id of pdok-id. Overpass is weg, maar bestaande
// cache-entries met osm_id blijven bereikbaar.
async function haalWaterOpId(osmId) {
  return db.prepare(
    'SELECT osm_id, naam, type, lat, lng, provincie, oppervlakte FROM waters WHERE osm_id = ?'
  ).get(osmId) || null;
}

// Oppervlakten zijn al exact bij PDOK (de geometrie wordt meegeleverd).
// Deze functies bestaan nog voor compatibiliteit met de /oppervlakte-route.
async function berekenOppervlakten(osmIds) {
  const uit = new Map();
  for (const id of osmIds) {
    const row = db.prepare('SELECT oppervlakte, opp_exact FROM waters WHERE osm_id = ?').get(id);
    uit.set(id, row && row.opp_exact ? row.oppervlakte : null);
  }
  return uit;
}

function bewaarOppervlakten(map) {
  const upd = db.prepare('UPDATE waters SET oppervlakte = ?, opp_exact = 1 WHERE osm_id = ?');
  tx(() => { for (const [id, m2] of map) if (m2 != null) upd.run(Math.round(m2), id); });
}

module.exports = {
  getWaters, haalWaterOpId, haalWaterOpLocatie, provincieVoor, bepaalType,
  berekenOppervlakten, bewaarOppervlakten, ringOppervlakte,
};
