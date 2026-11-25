'use strict';

// Kaartlogica: Leaflet + OSM, beperkt tot Nederland. Wateren laden NIET vanzelf:
// pas na een klik op "Laad wateren hier", of door een water op naam te zoeken.

const TYPE_KLEUR = {
  lake: '#1b6ca8', pond: '#2a9d8f', river: '#0b3d5c', canal: '#7b4fb0', stream: '#3bb273',
};

// ---- Kaart (alleen Nederland) ----
const NL_BOUNDS = L.latLngBounds([50.70, 3.05], [53.70, 7.35]);
const map = L.map('map', {
  minZoom: 7, maxBounds: NL_BOUNDS, maxBoundsViscosity: 1.0,
}).setView([52.15, 5.3], 8);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, bounds: NL_BOUNDS,
  attribution: '&copy; OpenStreetMap-bijdragers',
}).addTo(map);

// Masker: alles buiten Nederland (België, Duitsland, zee) effen grijs maken.
let NL_RINGEN = []; // buitenringen als [[lat, lng], ...], voor 'ligt dit in NL?'
map.createPane('masker');
map.getPane('masker').style.zIndex = 350; // boven de kaarttegels, onder de bolletjes
fetch('data/nl.geojson').then(r => r.json()).then(gj => {
  NL_RINGEN = gj.coordinates.map(p => p[0].map(([lng, lat]) => [lat, lng]));
  const wereld = [[-85, -180], [-85, 180], [85, 180], [85, -180]];
  L.polygon([wereld, ...NL_RINGEN], {
    pane: 'masker', stroke: false, fillColor: '#dbe3e8', fillOpacity: 1, interactive: false,
  }).addTo(map);
  L.polygon(NL_RINGEN, {
    pane: 'masker', color: '#0b3d5c', weight: 1.5, fill: false, interactive: false,
  }).addTo(map);
  if (laatsteWaters.length) tekenWaters(laatsteWaters); // al geladen wateren opnieuw filteren
}).catch(() => { /* zonder masker blijft de kaart gewoon werken */ });

// Ray-casting: ligt dit punt in (een van de ringen van) Nederland?
function inNL(lat, lng) {
  if (!NL_RINGEN.length) return true; // omtrek nog niet geladen: niet wegfilteren
  return NL_RINGEN.some(ring => {
    let binnen = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [yi, xi] = ring[i], [yj, xj] = ring[j];
      if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) binnen = !binnen;
    }
    return binnen;
  });
}

const waterLaag = L.layerGroup().addTo(map);
const zoekLaag = L.layerGroup().addTo(map);
const statusEl = document.getElementById('kaartStatus');
const panelEl = document.getElementById('panel');
const soortFilterEl = document.getElementById('soortFilter');
const laadKnop = document.getElementById('laadKnop');
const zoekInput = document.getElementById('zoekInput');
const zoekLijst = document.getElementById('zoekLijst');

let soortHabitats = {}; // soortnaam -> habitat_types[]
let actiefFilter = '';
let laatsteWaters = [];

function setStatus(tekst) { statusEl.textContent = tekst || ''; }

// Oppervlakte netjes tonen (m² -> ha/km²); het is een schatting uit de bbox.
function formatOpp(m2) {
  if (!m2) return '';
  if (m2 >= 1e6) return (m2 / 1e6).toFixed(1).replace('.', ',') + ' km²';
  if (m2 >= 1e4) return (m2 / 1e4).toFixed(1).replace('.', ',') + ' ha';
  return Math.round(m2 / 100) * 100 + ' m²';
}

// Vissoorten laden voor het filter
fetchJSON('/api/species').then(({ soorten }) => {
  soorten.forEach(s => {
    soortHabitats[s.naam] = s.habitat_types;
    const opt = document.createElement('option');
    opt.value = s.naam;
    opt.textContent = s.naam;
    soortFilterEl.appendChild(opt);
  });
}).catch(() => {});

soortFilterEl.addEventListener('change', () => {
  actiefFilter = soortFilterEl.value;
  tekenWaters(laatsteWaters);
});

function magTonen(water) {
  if (!inNL(water.lat, water.lng)) return false;
  if (!actiefFilter) return true;
  const habitats = soortHabitats[actiefFilter] || [];
  return habitats.includes(water.type);
}

function tekenWaters(waters) {
  waterLaag.clearLayers();
  let getoond = 0;
  waters.forEach(w => {
    if (!magTonen(w)) return;
    getoond++;
    const marker = L.circleMarker([w.lat, w.lng], {
      radius: 6,
      color: '#fff', weight: 1,
      fillColor: TYPE_KLEUR[w.type] || '#1b6ca8',
      fillOpacity: 0.9,
    });
    marker.bindTooltip(naamMetType(w));
    marker.on('click', () => openDetail(w));
    waterLaag.addLayer(marker);
  });
  const filterTekst = actiefFilter ? ` (filter: ${actiefFilter})` : '';
  // De server geeft maximaal 2000 wateren; zit je daarop, dan ontbreken de kleinste.
  const vol = waters.length >= 2000 ? ' — kleinste weggelaten, zoom in voor meer' : '';
  setStatus(`${getoond} wateren${filterTekst}${vol}`);
}

// ---- Wateren laden: alleen op verzoek (knop) ----
let laadBezig = false;

async function laadHier() {
  if (laadBezig) return;
  laadBezig = true;
  laadKnop.disabled = true;
  const b = map.getBounds();
  const bbox = [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()].join(',');
  let vorigRest = Infinity, stilstand = 0;
  try {
    for (let ronde = 1; ronde <= 15; ronde++) {
      setStatus(ronde === 1 ? 'Wateren laden…' : `Wateren laden… (nog ${vorigRest} stukjes)`);
      const data = await fetchJSON('/api/waters?bbox=' + bbox);
      if (data.melding) { setStatus(data.melding); waterLaag.clearLayers(); return; }
      laatsteWaters = data.waters;
      tekenWaters(data.waters);
      const rest = data.resterend || 0;
      if (!rest) return;
      if (rest >= vorigRest) {
        if (++stilstand >= 2) { setStatus(statusEl.textContent + ' — deels nog niet geladen, druk nogmaals'); return; }
      } else stilstand = 0;
      vorigRest = rest;
    }
  } catch (err) {
    setStatus('⚠️ ' + err.message);
  } finally {
    laadBezig = false;
    laadKnop.disabled = false;
  }
}
laadKnop.addEventListener('click', laadHier);
setStatus('Zoom in en druk op "Laad wateren hier"');

// ---- Zoeken op naam (heel Nederland) ----
let zoekTimer = null, zoekVolgnr = 0;

function toonZoekResultaten(lijst) {
  if (!lijst.length) { zoekLijst.innerHTML = '<div class="zoek-leeg">Geen wateren gevonden.</div>'; return; }
  zoekLijst.innerHTML = lijst.map((r, i) => `
    <button type="button" class="zoek-item" data-i="${i}">
      <strong>${esc(r.naam)}</strong>
      <span>${esc(r.type_label)}${r.provincie ? ' · ' + esc(r.provincie) : ''}</span>
    </button>`).join('');
  zoekLijst.querySelectorAll('.zoek-item').forEach(el =>
    el.addEventListener('click', () => kiesResultaat(lijst[Number(el.dataset.i)])));
}

async function zoek(q) {
  const nr = ++zoekVolgnr;
  zoekLijst.hidden = false;
  zoekLijst.innerHTML = '<div class="zoek-leeg">Zoeken…</div>';
  try {
    const { resultaten } = await fetchJSON('/api/waters/zoek?q=' + encodeURIComponent(q));
    if (nr === zoekVolgnr) toonZoekResultaten(resultaten);
  } catch (err) {
    if (nr === zoekVolgnr) zoekLijst.innerHTML = `<div class="zoek-leeg">⚠️ ${esc(err.message)}</div>`;
  }
}

function kiesResultaat(r) {
  zoekLijst.hidden = true;
  zoekInput.value = r.naam;
  zoekLaag.clearLayers();
  L.circleMarker([r.lat, r.lng], {
    radius: 9, color: '#fff', weight: 2, fillColor: '#e63946', fillOpacity: 0.95,
  }).bindTooltip(naamMetType(r)).on('click', () => openDetail(r)).addTo(zoekLaag);
  map.flyTo([r.lat, r.lng], Math.max(map.getZoom(), 13), { duration: 0.8 });
  openDetail(r);
}

// Pas zoeken na een korte pauze in het typen (en Nominatim vriendelijk behandelen).
zoekInput.addEventListener('input', () => {
  clearTimeout(zoekTimer);
  const q = zoekInput.value.trim();
  if (q.length < 3) { zoekLijst.hidden = true; return; }
  zoekTimer = setTimeout(() => zoek(q), 600);
});
zoekInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    clearTimeout(zoekTimer);
    const q = zoekInput.value.trim();
    if (q.length >= 2) zoek(q);
  } else if (e.key === 'Escape') {
    zoekLijst.hidden = true;
  }
});
document.addEventListener('click', e => { if (!e.target.closest('.zoek-wrap')) zoekLijst.hidden = true; });

// ---- Detailpaneel ----
// "Veluwemeer · Meer / plas"; zonder naam alleen het type.
function naamMetType(w) {
  return w.naam ? `${w.naam} · ${w.type_label || ''}`.replace(/ · $/, '') : (w.type_label || 'Naamloos water');
}

let detailNr = 0; // telt mee, zodat een traag antwoord het nieuwere paneel niet overschrijft
async function openDetail(water) {
  const nr = ++detailNr;
  panelEl.innerHTML = `<p class="muted">Gegevens laden voor ${esc(naamMetType(water))}…</p>`;
  try {
    let url = '/api/waters/detail?osm_id=' + encodeURIComponent(water.osm_id);
    if (water.lat) url += '&lat=' + water.lat;
    if (water.lng) url += '&lng=' + water.lng;
    if (water.naam) url += '&naam=' + encodeURIComponent(water.naam);
    const data = await fetchJSON(url);
    if (nr !== detailNr) return;
    panelEl.innerHTML = renderDetail(data);
    laadWeer(data.water, nr); // het weer komt er los achteraan
    laadOppervlakte(data.water, nr); // en de echte grootte van een meer/plas ook
  } catch (err) {
    if (nr === detailNr) panelEl.innerHTML = `<p>⚠️ ${esc(err.message)}</p>`;
  }
}

// Echte oppervlakte (uit de vorm van het water). De eerste keer kan dat even duren; bij een
// storing tonen we de grove schatting, en bij waterlopen (rivier/kanaal/beek) niets.
async function laadOppervlakte(w, nr) {
  if (w.type !== 'lake' && w.type !== 'pond') return;
  const slot = document.getElementById('oppSlot');
  if (!slot) return;
  slot.textContent = ' · grootte berekenen…';
  try {
    const d = await fetchJSON('/api/waters/oppervlakte?osm_id=' + encodeURIComponent(w.osm_id));
    if (nr !== detailNr) return;
    if (d.exact && d.oppervlakte) slot.textContent = ' · ca. ' + formatOpp(d.oppervlakte);
    else if (!d.exact && d.schatting) slot.textContent = ' · grove schatting ~' + formatOpp(d.schatting);
    else slot.textContent = '';
  } catch (_) {
    if (nr === detailNr) slot.textContent = '';
  }
}

async function laadWeer(w, nr) {
  const slot = document.getElementById('weerSlot');
  if (!slot) return;
  try {
    const { weer } = await fetchJSON(`/api/weather?lat=${w.lat}&lng=${w.lng}`);
    if (nr === detailNr) slot.innerHTML = renderWeer(weer);
  } catch (_) {
    if (nr === detailNr) slot.innerHTML = '<p class="muted">Het weer is nu niet beschikbaar.</p>';
  }
}

function renderWeer(weer) {
  if (!weer) return '';
  const m = weer.modifier;
  const redenen = m.redenen.length ? ' — ' + m.redenen.join(', ') : '';
  return `
    <div class="weer">
      <div class="groot">${Math.round(weer.luchttemp)}°C lucht · ~${weer.watertemp_schatting}°C water (schatting)</div>
      <div>Bewolking ${weer.bewolking}% · wind ${Math.round(weer.windsnelheid)} km/u</div>
      <div>Invloed op vangkans nu:
        <span class="mod-${m.label}">${m.label}</span>${esc(redenen)}</div>
    </div>`;
}

// Duidelijk label: waar komt deze soortenlijst vandaan, en hoe betrouwbaar is die?
function bronKader(data) {
  const w = data.water;
  if (data.bron === 'curated') {
    return `<div class="bron-kader bron-bekend">📘 <strong>Samengestelde lijst</strong> — voor dit water is
      met de hand een soortenlijst gemaakt op basis van sportvisserij-informatie en vergelijkbare
      wateren in de regio. Geen officiële visstandmeting.</div>`;
  }
  const regio = w.provincie ? ` en de regio (${esc(w.provincie)})` : '';
  return `<div class="bron-kader bron-schatting">🔎 <strong>Schatting</strong> — voor dit water is niets
    onderzocht. De soorten volgen uit het watertype (${esc(String(w.type_label).toLowerCase())})${regio}.
    Niemand heeft hier de visstand gemeten, dus het kan afwijken van de werkelijkheid.</div>`;
}

function renderDetail(data) {
  const w = data.water;
  const maandNaam = MAANDEN[NU_MAAND - 1];
  const totaal = data.totaal_mogelijk != null ? data.totaal_mogelijk : data.soorten.length;
  const hoogHtml = data.soorten.length
    ? data.soorten.map(soortKaart).join('')
    : `<p class="muted">Deze maand (${maandNaam}) heeft hier geen enkele soort een <strong>hoge</strong> kans.
       Er kunnen wel ${totaal} soorten voorkomen — zie hieronder de gemiddelde kansen, bekijk de
       jaarrond-kansen op de <a href="soorten.html">Vissoorten</a>-pagina, of kom terug in een ander seizoen.</p>`;
  const gem = data.soorten_gemiddeld || [];
  const gemHtml = gem.length
    ? `<div class="label sectie-kop">Gemiddelde kans in ${maandNaam} (${gem.length})</div>
       ${gem.map(soortKaart).join('')}`
    : '';
  return `
    <h2 class="water-titel">${esc(w.naam || 'Naamloos water')}</h2>
    <div class="water-sub">${esc(w.type_label)}${w.provincie ? ' · ' + esc(w.provincie) + ' (ca.)' : ''}<span id="oppSlot"></span></div>
    ${bronKader(data)}
    <div id="weerSlot"><p class="muted">⏳ Weer laden…</p></div>
    <div class="label">Hoge kans in ${maandNaam} (${data.soorten.length} van ${totaal} mogelijke soorten)</div>
    ${hoogHtml}
    ${gemHtml}
    <p class="legenda">
      <span><span class="dot" style="background:var(--hoog)"></span>goed</span>
      <span><span class="dot" style="background:var(--gemiddeld)"></span>gemiddeld</span>
      <span><span class="dot" style="background:var(--laag)"></span>slecht</span>
      <span><span class="dot" style="background:#7b8794"></span>gesloten tijd</span>
      — huidige maand omkaderd
    </p>`;
}
