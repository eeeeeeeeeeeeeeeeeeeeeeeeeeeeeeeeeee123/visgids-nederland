'use strict';

const express = require('express');
const router = express.Router();
const { identificeer, heeftApiKey } = require('../identify');

const TOEGESTAAN = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

// Laat de frontend weten of de functie beschikbaar is (API-key aanwezig).
router.get('/status', (req, res) => {
  res.json({ beschikbaar: heeftApiKey() });
});

// Foto -> waarschijnlijke vissoorten met percentages.
// Body: { image: "data:image/jpeg;base64,...." }
router.post('/', async (req, res) => {
  const image = String(req.body && req.body.image || '');
  const m = image.match(/^data:(image\/[a-zA-Z+]+);base64,(.+)$/);
  if (!m) return res.status(400).json({ error: 'Stuur een afbeelding als data-URL (image-veld).' });

  const mediaType = m[1];
  const base64 = m[2];
  if (!TOEGESTAAN.includes(mediaType)) {
    return res.status(400).json({ error: 'Gebruik JPG, PNG, WEBP of GIF.' });
  }

  try {
    const uitkomst = await identificeer(base64, mediaType);
    res.json(uitkomst);
  } catch (err) {
    if (err.code === 'NO_KEY') return res.status(503).json({ error: err.message, code: 'NO_KEY' });
    res.status(502).json({ error: err.message || 'Herkennen mislukt.' });
  }
});

module.exports = router;
