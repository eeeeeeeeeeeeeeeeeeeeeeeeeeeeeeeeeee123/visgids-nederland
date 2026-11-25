'use strict';

const express = require('express');
const router = express.Router();
const { getWeather } = require('../weather');

// Live condities + kans-modifier voor een coördinaat
router.get('/', async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (Number.isNaN(lat) || Number.isNaN(lng)) {
    return res.status(400).json({ error: 'Geef lat en lng' });
  }
  try {
    res.json({ weer: await getWeather(lat, lng) });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

module.exports = router;
