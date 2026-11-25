'use strict';

const path = require('path');
const fs = require('fs');
const express = require('express');

// Mini .env-lader (geen extra dependency): leest visgids/.env indien aanwezig.
(() => {
  try {
    const envPad = path.join(__dirname, '..', '.env');
    for (const regel of fs.readFileSync(envPad, 'utf8').split(/\r?\n/)) {
      const m = regel.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch (_) { /* geen .env, prima */ }
})();

const apiApp = require('./app');

const server = express();
const PORT = process.env.PORT || 3100;

server.use('/api', apiApp);
server.use(express.static(path.join(__dirname, '..', 'public')));

server.listen(PORT, () => {
  console.log(`Visgids draait op http://localhost:${PORT}`);
});
