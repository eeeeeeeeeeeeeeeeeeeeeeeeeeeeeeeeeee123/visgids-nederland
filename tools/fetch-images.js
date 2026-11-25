'use strict';

// Haalt per vissoort een kleine foto (thumbnail) op van Wikipedia (gratis,
// geen key) en schrijft ze naar src/images.json. Werkt ook de database bij.
// Gebruik:  node tools/fetch-images.js
//
// Wikipedia/Wikimedia-afbeeldingen; controleer licenties bij hergebruik.
// Werkt in BATCHES (meerdere titels per verzoek) om rate-limits te vermijden.

const fs = require('fs');
const path = require('path');
const { db } = require('../src/db');

const UA = 'Visgids-NL/1.0 (hobbyproject; fish guide; contact via app)';
const slaap = (ms) => new Promise(r => setTimeout(r, ms));

function chunk(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

// Geeft map: inputTitel -> thumbnail-URL (voor de titels die een foto hebben).
async function batchThumbs(taal, titels) {
  const url = `https://${taal}.wikipedia.org/w/api.php`
    + `?action=query&format=json&prop=pageimages&piprop=thumbnail`
    + `&pithumbsize=320&pilimit=50&redirects=1`
    + `&titles=${encodeURIComponent(titels.join('|'))}`;
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status} op ${taal}.wikipedia`);
  const q = (await res.json()).query || {};

  // Alias-keten opbouwen (genormaliseerd + redirects) om input -> eindtitel te volgen
  const alias = {};
  (q.normalized || []).forEach(n => { alias[n.from] = n.to; });
  (q.redirects || []).forEach(r => { alias[r.from] = r.to; });
  const resolve = (t) => {
    let cur = t; const seen = new Set();
    while (alias[cur] && !seen.has(cur)) { seen.add(cur); cur = alias[cur]; }
    return cur;
  };

  const byTitle = {};
  Object.values(q.pages || {}).forEach(p => {
    if (p.thumbnail && p.thumbnail.source) byTitle[p.title] = p.thumbnail.source;
  });

  const out = {};
  titels.forEach(t => { const f = resolve(t); if (byTitle[f]) out[t] = byTitle[f]; });
  return out;
}

// Probeer een lijst namen op te halen via een (taal, naam-kiezer); vult `found`.
async function pass(label, taal, soorten, kies, found) {
  const open = soorten.filter(s => !found[s.naam_nl]);
  if (!open.length) return;
  // map titel -> soort, en let op dubbele titels
  const titelVanSoort = new Map();
  open.forEach(s => titelVanSoort.set(s.naam_nl, kies(s)));
  const batches = chunk(open, 20);
  for (const batch of batches) {
    const titels = [...new Set(batch.map(s => titelVanSoort.get(s.naam_nl)))];
    try {
      const res = await batchThumbs(taal, titels);
      for (const s of batch) {
        const url = res[titelVanSoort.get(s.naam_nl)];
        if (url) found[s.naam_nl] = url;
      }
    } catch (e) {
      console.log(`  (batch faalde op ${label}: ${e.message})`);
    }
    await slaap(400);
  }
}

async function run() {
  const soorten = db.prepare('SELECT id, naam_nl, naam_wetenschappelijk FROM species ORDER BY naam_nl').all();
  if (!soorten.length) { console.log('Geen soorten. Draai eerst: npm run seed'); return; }

  const found = {};
  await pass('NL-naam', 'nl', soorten, s => s.naam_nl, found);
  await pass('NL-wetenschappelijk', 'nl', soorten, s => s.naam_wetenschappelijk, found);
  await pass('EN-wetenschappelijk', 'en', soorten, s => s.naam_wetenschappelijk, found);

  const upd = db.prepare('UPDATE species SET afbeelding = ? WHERE id = ?');
  let n = 0;
  for (const s of soorten) {
    if (found[s.naam_nl]) { upd.run(found[s.naam_nl], s.id); n++; }
    console.log(`${found[s.naam_nl] ? '✓' : '·'} ${s.naam_nl}`);
  }

  const out = path.join(__dirname, '..', 'src', 'images.json');
  fs.writeFileSync(out, JSON.stringify(found, null, 2));
  console.log(`\nKlaar: ${n}/${soorten.length} foto's. Opgeslagen in ${out}`);
}

run();
