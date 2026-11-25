'use strict';

const express = require('express');
const router = express.Router();
const { db } = require('../db');
const {
  getWaters, haalWaterOpId, haalWaterOpLocatie, provincieVoor, bepaalType,
  berekenOppervlakten, bewaarOppervlakten,
} = require('../overpass');
const { zoekNominatim } = require('../nominatim');
const { eenduidigType, clusterLeden, kiesType } = require('../groeperen');
const { soortenVoorWater } = require('../species');

const TYPE_LABEL = {
  lake: 'Meer / plas', pond: 'Vijver / ven', river: 'Rivier',
  canal: 'Kanaal / vaart', stream: 'Beek',
};

// Wateren in de huidige kaartuitsnede: ?bbox=zuid,west,noord,oost
// Antwoord bevat 'resterend': het aantal tegels dat nog niet geladen is (client vraagt dan door).
router.get('/', async (req, res) => {
  const bbox = String(req.query.bbox || '').split(',').map(Number);
  if (bbox.length !== 4 || bbox.some(Number.isNaN)) {
    return res.status(400).json({ error: 'Geef bbox=zuid,west,noord,oost' });
  }
  const [s, w, n, e] = bbox;
  // Bescherm tegen te grote gebieden (te veel Overpass-werk).
  if ((n - s) > 0.6 || (e - w) > 0.9) {
    return res.json({ waters: [], melding: 'Zoom verder in om wateren te laden.' });
  }
  try {
    const { rows, resterend } = await getWaters(s, w, n, e);
    res.json({
      waters: rows.map(x => ({ ...x, type_label: TYPE_LABEL[x.type] || x.type })),
      resterend,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function alsResultaat(r) {
  return {
    osm_id: r.osm_id, naam: r.naam, type: r.type,
    type_label: TYPE_LABEL[r.type] || r.type,
    provincie: r.provincie, lat: r.lat, lng: r.lng,
  };
}

// Zoeken op naam in heel Nederland: eerst wat we al kennen (database), daarna aangevuld
// met Nominatim. Antwoord: { resultaten: [{ osm_id, naam, type_label, provincie, lat, lng }] }
router.get('/zoek', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json({ resultaten: [] });

  const laag = q.toLowerCase();
  const rows = db.prepare(`
    SELECT osm_id, naam, type, lat, lng, provincie, oppervlakte
    FROM waters
    WHERE naam IS NOT NULL AND lower(naam) LIKE ?
    ORDER BY (lower(naam) = ?) DESC, length(naam), COALESCE(oppervlakte, 0) DESC
    LIMIT 80
  `).all('%' + laag.replace(/[%_]/g, '') + '%', laag);

  // Eén resultaat per naam (een rivier bestaat uit tientallen stukjes met dezelfde naam).
  const perNaam = new Map();
  for (const r of rows) {
    const k = r.naam.toLowerCase();
    if (!perNaam.has(k)) perNaam.set(k, r);
  }
  // Type zoals de kaart het toont (alle stukjes van dit water samen), niet van één stukje.
  const resultaten = [...perNaam.values()].slice(0, 8)
    .map(r => alsResultaat({ ...r, type: eenduidigType(r) }));

  // Te weinig bekend? Vul aan via Nominatim + PDOK-tegel laden.
  if (resultaten.length < 5) {
    try {
      for (const r of await zoekNominatim(q)) {
        const k = (r.naam || '').toLowerCase();
        if (!k || perNaam.has(k)) continue;
        perNaam.set(k, true);
        // Probeer de PDOK-tegel te laden en het water op naam te vinden.
        const pdok = await haalWaterOpLocatie(r.naam, r.lat, r.lng);
        if (pdok) {
          resultaten.push(alsResultaat({ ...pdok, type: eenduidigType(pdok) }));
        } else {
          const type = r.waterway
            ? (r.waterway === 'river' ? 'river' : r.waterway === 'stream' ? 'stream' : 'canal')
            : bepaalType({ name: r.naam });
          resultaten.push(alsResultaat({
            osm_id: r.osm_id, naam: r.naam, type,
            provincie: provincieVoor(r.lat, r.lng), lat: r.lat, lng: r.lng,
          }));
        }
        if (resultaten.length >= 10) break;
      }
    } catch (_) { /* zonder Nominatim tonen we gewoon wat we hebben */ }
  }
  // Exacte naam eerst, dan namen die met de zoekterm beginnen, dan de rest (stabiele volgorde).
  const rang = r => { const n = (r.naam || '').toLowerCase(); return n === laag ? 0 : n.startsWith(laag) ? 1 : 2; };
  resultaten.sort((a, b) => rang(a) - rang(b));
  res.json({ resultaten });
});

const MAX_STUKJES_METEN = 60; // zo'n groot "water" van losse stukjes meten we niet

// Echte oppervlakte van een meer/plas: de vorm van alle stukjes met dezelfde naam bij elkaar
// opgeteld. De eerste keer haalt dit de vorm bij Overpass op (kan een paar seconden duren,
// bij het IJsselmeer langer); daarna staat het in de database en is het direct.
// Antwoord: { oppervlakte (m² of null), exact (bool), schatting (grove m², als terugval) }
router.get('/oppervlakte', async (req, res) => {
  const osmId = String(req.query.osm_id || '');
  const water = db.prepare(
    'SELECT osm_id, naam, type, lat, lng, oppervlakte, opp_exact FROM waters WHERE osm_id = ?'
  ).get(osmId);
  if (!water) return res.status(404).json({ error: 'Water niet gevonden.' });

  const leden = clusterLeden(water);
  const type = kiesType(leden);
  if (type !== 'lake' && type !== 'pond') {
    return res.json({ oppervlakte: null, exact: false, reden: 'waterloop' }); // geen plasoppervlak
  }
  const schatting = leden.reduce((s, l) => s + (l.oppervlakte || 0), 0) || null;
  if (leden.length > MAX_STUKJES_METEN) return res.json({ oppervlakte: null, exact: false, schatting });

  const nogTeMeten = leden.filter(l => !l.opp_exact);
  let gelukt = true;
  if (nogTeMeten.length) {
    try { bewaarOppervlakten(await berekenOppervlakten(nogTeMeten.map(l => l.osm_id))); }
    catch (_) { gelukt = false; } // Overpass druk: val terug op de schatting
  }
  const ids = leden.map(l => l.osm_id);
  const nu = db.prepare(
    `SELECT oppervlakte, opp_exact FROM waters WHERE osm_id IN (${ids.map(() => '?').join(',')})`
  ).all(...ids);
  const exact = gelukt && nu.every(r => r.opp_exact === 1);
  const totaal = nu.reduce((s, r) => s + (r.oppervlakte || 0), 0);
  res.json({ oppervlakte: exact ? (totaal || null) : null, exact, schatting, stukjes: leden.length });
});

// Detail van één water (osm_id bevat een slash, dus via querystring).
router.get('/detail', async (req, res) => {
  const osmId = String(req.query.osm_id || '');
  if (!osmId) return res.status(400).json({ error: 'osm_id ontbreekt' });

  const kolommen = 'osm_id, naam, type, lat, lng, provincie, oppervlakte';
  let water = db.prepare(`SELECT ${kolommen} FROM waters WHERE osm_id = ?`).get(osmId);
  if (!water) {
    // Via zoeken geopend maar nog niet geladen: probeer PDOK-tegel rond de locatie.
    const lat = parseFloat(req.query.lat), lng = parseFloat(req.query.lng);
    const naam = req.query.naam || '';
    try {
      water = naam && !isNaN(lat) && !isNaN(lng)
        ? await haalWaterOpLocatie(naam, lat, lng)
        : await haalWaterOpId(osmId);
    } catch (_) { /* hieronder: 404 */ }
  }
  if (!water) return res.status(404).json({ error: 'Water niet gevonden (mogelijk uit cache verlopen).' });
  // Eén gezamenlijk type voor het hele water (een stukje 'kanaal' + een stukje 'meer' met
  // dezelfde naam is hetzelfde water); zo klopt het paneel met de kaart en de soortenlijst.
  water = { ...water, type: eenduidigType(water) };

  // Het weer zit hier bewust NIET in: de pagina haalt dat los op (/api/weather) zodat
  // soorten, aas en maandkansen meteen verschijnen, ook als het weer traag is.
  const alle = soortenVoorWater(water);
  // Hoge kans bovenaan; gemiddelde kans eronder (lage kans / gesloten tijd tonen we niet).
  const hoog = alle.filter(s => s.kans_deze_maand === 'hoog');
  const gemiddeld = alle.filter(s => s.kans_deze_maand === 'gemiddeld');
  const overrideHit = db.prepare(
    'SELECT 1 FROM water_species_overrides WHERE ? LIKE \'%\' || water_match || \'%\' LIMIT 1'
  ).get((water.naam || '').toLowerCase());

  res.json({
    water: { ...water, type_label: TYPE_LABEL[water.type] || water.type },
    bron: overrideHit ? 'curated' : 'heuristiek',
    soorten: hoog,
    soorten_gemiddeld: gemiddeld,
    totaal_mogelijk: alle.length, // hoeveel soorten hier in totaal kunnen voorkomen
  });
});

module.exports = router;
