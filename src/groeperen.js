'use strict';

// OpenStreetMap knipt één water in losse stukjes: een kanaal bestaat uit tientallen
// "ways", een plassengebied uit meerdere vlakken, een rivier is vaak een lijn én een vlak.
// Elk stukje heeft in onze database een eigen rij, met soms een ander type.
// Dit bestand voegt stukjes met DEZELFDE NAAM die dicht bij elkaar liggen samen tot één
// water, met één gezamenlijk type.

const { db } = require('./db');

const KOPPEL_KM = 3;  // stukjes met dezelfde naam binnen 3 km (aaneengeschakeld) = zelfde water
const MARKER_KM = 8;  // een lange waterloop krijgt één bolletje per ~8 km, zodat je 'm overal vindt

// Vlakke afstandsbenadering in km; ruim voldoende voor afstanden van enkele kilometers.
function afstandKm(a, b) {
  const dLat = (a.lat - b.lat) * 111.32;
  const dLng = (a.lng - b.lng) * 111.32 * Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180);
  return Math.hypot(dLat, dLng);
}

// Verdeelt rijen in groepen die (aaneengeschakeld) binnen `km` van elkaar liggen.
function clusters(leden, km = KOPPEL_KM) {
  const n = leden.length;
  const ouder = leden.map((_, i) => i);
  const wortel = (i) => { while (ouder[i] !== i) { ouder[i] = ouder[ouder[i]]; i = ouder[i]; } return i; };
  const op = leden.map((_, i) => i).sort((a, b) => leden[a].lat - leden[b].lat);
  const dLatMax = km / 111.32;
  for (let x = 0; x < n; x++) {
    const i = op[x];
    for (let y = x + 1; y < n; y++) {
      const j = op[y];
      if (leden[j].lat - leden[i].lat > dLatMax) break; // gesorteerd op breedtegraad: verder is te ver
      if (afstandKm(leden[i], leden[j]) <= km) ouder[wortel(i)] = wortel(j);
    }
  }
  const groepen = new Map();
  leden.forEach((l, i) => {
    const w = wortel(i);
    if (!groepen.has(w)) groepen.set(w, []);
    groepen.get(w).push(l);
  });
  return [...groepen.values()];
}

// Eén type voor het hele water. Een waterloop (rivier/kanaal/beek) wint van "plas":
// een rivier getekend als lijn én vlak heeft anders een lijn 'rivier' en een vlak 'meer'.
function kiesType(leden) {
  const tel = {};
  for (const l of leden) tel[l.type] = (tel[l.type] || 0) + 1;
  const loop = ['river', 'canal', 'stream'].filter(t => tel[t]);
  if (loop.length) return loop.sort((a, b) => tel[b] - tel[a])[0]; // meest voorkomende waterloop
  return tel.lake ? 'lake' : 'pond';
}

// Welk stukje staat voor de groep? Een plas: het grootste vlak. Een waterloop: het stukje
// dat het dichtst bij het midden van het stuk ligt.
function vertegenwoordiger(leden, type) {
  let kies;
  if (type === 'lake' || type === 'pond') {
    kies = leden.reduce((b, l) => ((l.oppervlakte || 0) > (b.oppervlakte || 0) ? l : b), leden[0]);
  } else {
    const mid = {
      lat: leden.reduce((s, l) => s + l.lat, 0) / leden.length,
      lng: leden.reduce((s, l) => s + l.lng, 0) / leden.length,
    };
    kies = leden.reduce((b, l) => (afstandKm(l, mid) < afstandKm(b, mid) ? l : b), leden[0]);
  }
  return { ...kies, type, stukjes: leden.length };
}

// Waterloop in vakken van MARKER_KM: één vertegenwoordiger per vak.
function perVak(leden) {
  const vakken = new Map();
  const dLat = MARKER_KM / 111.32;
  for (const l of leden) {
    const dLng = MARKER_KM / (111.32 * Math.cos(l.lat * Math.PI / 180));
    const sleutel = `${Math.floor(l.lat / dLat)}|${Math.floor(l.lng / dLng)}`;
    if (!vakken.has(sleutel)) vakken.set(sleutel, []);
    vakken.get(sleutel).push(l);
  }
  return [...vakken.values()];
}

// Hoofdfunctie voor de kaart: voegt stukjes samen. Rijen zonder naam blijven zoals ze zijn.
function groepeer(rows) {
  const uit = [];
  const perNaam = new Map();
  for (const r of rows) {
    if (!r.naam) { uit.push(r); continue; }
    const k = r.naam.trim().toLowerCase();
    if (!perNaam.has(k)) perNaam.set(k, []);
    perNaam.get(k).push(r);
  }
  for (const leden of perNaam.values()) {
    for (const water of clusters(leden)) {
      const type = kiesType(water);
      if (type === 'lake' || type === 'pond') {
        uit.push(vertegenwoordiger(water, type));
      } else {
        for (const vak of perVak(water)) uit.push(vertegenwoordiger(vak, type));
      }
    }
  }
  return uit;
}

// Het gezamenlijke type van het water waar deze rij bij hoort (voor het detailpaneel en de
// soortenlijst, zodat die overeenkomt met wat de kaart toont).
function eenduidigType(water) {
  if (!water || !water.naam) return water ? water.type : null;
  return kiesType(clusterLeden(water));
}

// Alle stukjes die samen "dit water" vormen (zelfde naam, aaneengeschakeld binnen KOPPEL_KM).
// Een water zonder naam staat op zichzelf.
function clusterLeden(water) {
  if (!water || !water.naam) return [water];
  const rows = db.prepare(`
    SELECT osm_id, naam, type, lat, lng, oppervlakte, opp_exact FROM waters
    WHERE lower(naam) = lower(?) AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?
  `).all(water.naam, water.lat - 0.12, water.lat + 0.12, water.lng - 0.2, water.lng + 0.2);
  return clusters(rows).find(c => c.some(r => r.osm_id === water.osm_id)) || [water];
}

module.exports = { groepeer, clusters, kiesType, eenduidigType, clusterLeden };
