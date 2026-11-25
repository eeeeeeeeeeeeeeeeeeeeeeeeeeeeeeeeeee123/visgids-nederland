'use strict';

const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const IS_LAMBDA = !!process.env.LAMBDA_TASK_ROOT;
const SRC_DB = path.join(__dirname, '..', 'data', 'visgids.db');
const TMP_DB = '/tmp/visgids.db';

let DB_PATH;
if (IS_LAMBDA) {
  if (!fs.existsSync(TMP_DB)) fs.copyFileSync(SRC_DB, TMP_DB);
  DB_PATH = TMP_DB;
} else {
  fs.mkdirSync(path.dirname(SRC_DB), { recursive: true });
  DB_PATH = SRC_DB;
}

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = ' + (IS_LAMBDA ? 'DELETE' : 'WAL'));
db.exec('PRAGMA foreign_keys = ON');

function tx(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

function init() {
  const sm = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='species_months'").get();
  if (sm && sm.sql && !sm.sql.includes('gesloten')) {
    db.exec('DROP TABLE species_months;');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS species (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      naam_nl TEXT NOT NULL UNIQUE,
      naam_wetenschappelijk TEXT,
      omschrijving TEXT,
      technieken TEXT,
      habitat_types TEXT NOT NULL DEFAULT '[]',
      afbeelding TEXT
    );

    CREATE TABLE IF NOT EXISTS species_baits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      species_id INTEGER NOT NULL,
      aas TEXT NOT NULL,
      seizoen_voorkeur TEXT,
      FOREIGN KEY (species_id) REFERENCES species(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS species_months (
      species_id INTEGER NOT NULL,
      maand INTEGER NOT NULL CHECK (maand BETWEEN 1 AND 12),
      kans TEXT NOT NULL CHECK (kans IN ('laag','gemiddeld','hoog','gesloten')),
      PRIMARY KEY (species_id, maand),
      FOREIGN KEY (species_id) REFERENCES species(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS waters (
      osm_id TEXT PRIMARY KEY,
      naam TEXT,
      type TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      provincie TEXT,
      oppervlakte REAL,
      laatst_gecachet INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_waters_latlng ON waters(lat, lng);

    CREATE TABLE IF NOT EXISTS fetched_tiles (
      tile_key TEXT PRIMARY KEY,
      opgehaald_op INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS water_species_overrides (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      water_match TEXT NOT NULL,
      species_naam TEXT NOT NULL
    );
  `);

  const kolommen = db.prepare('PRAGMA table_info(waters)').all().map(k => k.name);
  if (!kolommen.includes('opp_exact')) {
    db.exec('ALTER TABLE waters ADD COLUMN opp_exact INTEGER NOT NULL DEFAULT 0;');
  }

  const heeftOverpass = db.prepare(
    "SELECT 1 FROM waters WHERE osm_id LIKE 'way/%' OR osm_id LIKE 'relation/%' LIMIT 1"
  ).get();
  if (heeftOverpass) {
    db.exec('DELETE FROM waters;');
    db.exec('DELETE FROM fetched_tiles;');
  }
}

init();

module.exports = { db, init, tx, DB_PATH };
