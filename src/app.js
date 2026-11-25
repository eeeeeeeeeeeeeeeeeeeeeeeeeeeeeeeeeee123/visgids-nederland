'use strict';

const express = require('express');

require('./db');

const app = express();
app.use(express.json({ limit: '12mb' }));

app.use('/waters', require('./routes/waters'));
app.use('/species', require('./routes/species'));
app.use('/weather', require('./routes/weather'));
app.use('/identify', require('./routes/identify'));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Interne serverfout' });
});

module.exports = app;
