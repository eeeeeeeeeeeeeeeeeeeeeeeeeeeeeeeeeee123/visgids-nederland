'use strict';

const express = require('express');
const router = express.Router();
const { alleSoorten, soortOpId } = require('../species');

// Alle vissoorten (naslag)
router.get('/', (req, res) => {
  res.json({ soorten: alleSoorten() });
});

// Eén soort op id
router.get('/:id', (req, res) => {
  const soort = soortOpId(Number(req.params.id));
  if (!soort) return res.status(404).json({ error: 'Soort niet gevonden' });
  res.json({ soort });
});

module.exports = router;
