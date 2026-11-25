'use strict';

// Koppelt een water aan waarschijnlijke vissoorten en bundelt aas + maandkans.
// Twee bronnen: (1) curated overrides voor bekende wateren, (2) heuristiek op
// basis van watertype. De uitkomst is een INSCHATTING, geen garantie.

const { db } = require('./db');

const NIVEAU = { laag: 0, gemiddeld: 1, hoog: 2 };
const NIVEAU_LABEL = ['laag', 'gemiddeld', 'hoog'];

// Soorten die alleen via een curated override verschijnen (uitgezet/plaatsgebonden),
// nooit via de generieke watertype-heuristiek. Zo duikt er geen forel of graskarper
// op in willekeurige meren/plassen waar geen bewijs voor is.
const ALLEEN_CURATED = new Set([
  'Beekforel', 'Bronforel', 'Regenboogforel', 'Vlagzalm', 'Zeeforel',
  'Graskarper', 'Grootkopkarper', 'Zilverkarper',
]);

// Regio-inschatting voor de heuristiek (achtervang bij NIET-benoemde wateren).
// Sommige soorten komen maar in een deel van NL voor; buiten die provincies tonen
// we ze niet als 'waarschijnlijk'. Benoemde (curated) wateren blijven ongemoeid.
const RIVIER_PROV = new Set([ // Maas-/Rijn-/IJssel-stroomgebieden
  'Limburg', 'Gelderland', 'Noord-Brabant', 'Overijssel', 'Utrecht', 'Zuid-Holland',
]);
// Brak/getijde-invloed in de achtervang (niet-benoemde wateren). Friesland, Groningen en
// Flevoland staan hier bewust NIET: daar zitten zout/brak water en polders door elkaar, en
// een gewone sloot in een polder krijgt dan ten onrechte een zeevis. De echt brakke
// wateren daar (Lauwersmeer, Dollard, IJsselmeer…) staan als handmatige lijst in seed.js.
const KUST_PROV = new Set(['Zuid-Holland', 'Zeeland', 'Noord-Holland']);
// Uitgesproken stroomvissen (grote rivieren) — niet in noordelijke/westelijke stilstaande wateren.
// Incl. de Maas-/Rijn-gebonden invasieve grondels (Zwartbekgrondel NIET: die rukt overal op).
const STROOMVIS = new Set([
  'Barbeel', 'Kopvoorn', 'Serpeling', 'Blauwneus', 'Donaubrasem', 'Sneep', 'Gestippelde alver',
  'Kesslers grondel', 'Marmergrondel', 'Pontische stroomgrondel', 'Witvingrondel',
]);
// Brak-/kustsoorten — niet in binnenlandse zoetwateren zonder getij.
const BRAKVIS = new Set([
  'Bot', 'Diklipharder', 'Dunlipharder', 'Spiering', 'Fint', 'Zeeprik', 'Elft', 'Houting',
]);

// Past een soort qua regio bij dit water? (alleen relevant voor de heuristiek)
function regioPast(naam, provincie) {
  if (!provincie) return true;              // regio onbekend -> niet weg­filteren
  if (STROOMVIS.has(naam)) return RIVIER_PROV.has(provincie);
  if (BRAKVIS.has(naam)) return KUST_PROV.has(provincie);
  return true;                              // alle overige soorten: heel NL
}

function laadSoort(row) {
  const aas = db.prepare('SELECT aas FROM species_baits WHERE species_id = ?')
    .all(row.id).map(r => r.aas);
  const maandenRows = db.prepare(
    'SELECT maand, kans FROM species_months WHERE species_id = ? ORDER BY maand'
  ).all(row.id);
  const maanden = maandenRows.map(m => ({ maand: m.maand, kans: m.kans }));

  // Soort-type + schone kenmerken afleiden uit de prefix in omschrijving.
  const ruw = row.omschrijving || '';
  let soort = 'inheems';
  let kenmerken = ruw;
  if (ruw.startsWith('🔒')) { soort = 'beschermd'; kenmerken = ruw.replace(/^🔒\s*Beschermd\.\s*/, ''); }
  else if (ruw.startsWith('⚠️')) { soort = 'exoot'; kenmerken = ruw.replace(/^⚠️\s*Exoot\.\s*/, ''); }

  return {
    id: row.id,
    naam: row.naam_nl,
    wetenschappelijk: row.naam_wetenschappelijk,
    soort,                 // 'inheems' | 'exoot' | 'beschermd'
    kenmerken,             // schone herkenningstekst
    omschrijving: row.omschrijving, // (rauw, voor compatibiliteit)
    technieken: row.technieken,
    habitat_types: JSON.parse(row.habitat_types || '[]'),
    afbeelding: row.afbeelding || null,
    aas,
    maanden,
  };
}

function alleSoorten() {
  return db.prepare('SELECT * FROM species ORDER BY naam_nl').all().map(laadSoort);
}

function soortOpId(id) {
  const row = db.prepare('SELECT * FROM species WHERE id = ?').get(id);
  return row ? laadSoort(row) : null;
}

// Bepaalt de soorten voor een water. weerModifier (-1..+1) is optioneel.
function soortenVoorWater(water, weerModifier = 0) {
  const naam = (water.naam || '').toLowerCase();
  let gekozen = [];
  let bron = 'heuristiek';

  if (naam) {
    // Alle overrides waarvan de naam-substring in de waternaam voorkomt.
    const treffers = db.prepare(
      'SELECT water_match, species_naam FROM water_species_overrides WHERE ? LIKE \'%\' || water_match || \'%\''
    ).all(naam);
    if (treffers.length) {
      // Meest specifieke (langste) match wint, zodat 'ijsselmeer' niet botst met
      // 'ijssel' of 'maasplas' met 'maas'. Bij gelijke lengte: samenvoegen.
      const maxLen = Math.max(...treffers.map(t => t.water_match.length));
      const namen = [...new Set(
        treffers.filter(t => t.water_match.length === maxLen).map(t => t.species_naam)
      )];
      bron = 'curated';
      gekozen = namen
        .map(n => db.prepare('SELECT * FROM species WHERE naam_nl = ?').get(n))
        .filter(Boolean)
        .map(laadSoort);
    }
  }

  if (!gekozen.length) {
    // Heuristiek: soorten waarvan (a) het watertype past, (b) die niet uitsluitend
    // via een override horen te verschijnen (forel, Aziatische karpers), en (c) die
    // qua REGIO bij de provincie van dit water passen — zo geen kopvoorn in een
    // Gronings slootje of bot in een Limburgse plas.
    gekozen = alleSoorten().filter(s =>
      s.habitat_types.includes(water.type)
      && !ALLEEN_CURATED.has(s.naam)
      && regioPast(s.naam, water.provincie));
  }

  const maand = new Date().getMonth() + 1;
  const sortVal = (k) => k === 'gesloten' ? -1 : (NIVEAU[k] != null ? NIVEAU[k] : 1);
  return gekozen.map(s => {
    const mk = s.maanden.find(m => m.maand === maand);
    const kans = mk ? mk.kans : 'gemiddeld';
    if (kans === 'gesloten') {
      // Gesloten tijd: niet vangbaar deze maand; valt buiten het 'hoog'-filter.
      return { ...s, kans_deze_maand: 'gesloten', kans_deze_maand_weer: 'gesloten' };
    }
    const basis = NIVEAU[kans];
    const aangepast = Math.max(0, Math.min(2, basis + weerModifier));
    return {
      ...s,
      kans_deze_maand: NIVEAU_LABEL[basis],
      kans_deze_maand_weer: NIVEAU_LABEL[aangepast],
    };
  }).sort((a, b) => sortVal(b.kans_deze_maand) - sortVal(a.kans_deze_maand));
}

module.exports = { soortenVoorWater, alleSoorten, soortOpId, NIVEAU, NIVEAU_LABEL };
