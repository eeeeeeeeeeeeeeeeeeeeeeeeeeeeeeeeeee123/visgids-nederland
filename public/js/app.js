'use strict';

// Gedeelde helpers voor kaart- en naslagpagina.

const MAANDEN = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const NU_MAAND = new Date().getMonth() + 1;

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function kansPill(kans) {
  return `<span class="kans-pill kans-${kans}">${kans}</span>`;
}

// Bouwt een 12-maands balk; markeert de huidige maand.
function maandbalk(maanden) {
  const cells = maanden.map(m => {
    const nu = m.maand === NU_MAAND ? ' nu' : '';
    return `<div class="m ${m.kans}${nu}" title="${MAANDEN[m.maand - 1]}: ${m.kans}">${MAANDEN[m.maand - 1]}</div>`;
  }).join('');
  return `<div class="maandbalk">${cells}</div>`;
}

function aasLijst(aas) {
  // Alle aassoorten gelijkwaardig tonen (geen rangschikking).
  return `<div class="aas-lijst">${aas.map(a => `<span>${esc(a)}</span>`).join('')}</div>`;
}

const WATER_LABEL = {
  lake: 'Meren & plassen', pond: 'Vijvers & vennen', river: 'Rivieren',
  canal: 'Kanalen & vaarten', stream: 'Beken',
};
const SOORT_BADGE = {
  inheems: '<span class="tag tag-inheems">inheems</span>',
  exoot: '<span class="tag tag-exoot">⚠️ exoot</span>',
  beschermd: '<span class="tag tag-beschermd">🔒 beschermd</span>',
};

function waterLijst(habitats) {
  return `<div class="water-tags">${(habitats || []).map(h =>
    `<span>${esc(WATER_LABEL[h] || h)}</span>`).join('')}</div>`;
}

// Registratie zodat een kaartklik het juiste soort-object in de modal opent.
const SOORT_REGISTER = {};

function fotoEl(s, klasse) {
  return s.afbeelding
    ? `<img class="${klasse}" src="${esc(s.afbeelding)}" alt="${esc(s.naam)}" loading="lazy"
         onerror="this.parentNode.classList.add('leeg'); this.remove();">`
    : '<span class="leeg-vis">🐟</span>';
}

function aasBlokFor(s) {
  if (s.soort === 'beschermd') {
    const melding = `<p class="beschermd-melding">🔒 Beschermde soort — niet gericht bevissen; bij vangst direct terugzetten.</p>`;
    // Sommige beschermde soorten (zoals paling) mogen mét VISpas en buiten de
    // gesloten tijd wél bevist worden — toon dan het aas onder de waarschuwing.
    return (s.aas && s.aas.length)
      ? melding + `<div class="label">Aas (alleen met VISpas, let op gesloten tijd)</div>${aasLijst(s.aas)}`
      : melding;
  }
  return (s.aas && s.aas.length)
    ? `<div class="label">Beste aas</div>${aasLijst(s.aas)}`
    : `<p class="muted">Niet met aas te vangen.</p>`;
}

// Eén vis-kopje (klikbaar): foto · naam · kenmerken · beste aas · beste wateren · seizoenskans.
function soortKaart(s) {
  SOORT_REGISTER[s.id] = s;
  const kansNu = s.kans_deze_maand || (s.maanden.find(m => m.maand === NU_MAAND) || {}).kans;
  return `
    <div class="soort klikbaar" data-soort-id="${s.id}" title="Klik voor groot scherm">
      <div class="soort-banner">${fotoEl(s, 'soort-foto')}</div>
      <div class="soort-titel">
        <h3>${esc(s.naam)} ${kansNu ? kansPill(kansNu) : ''}</h3>
        <div class="wet">${esc(s.wetenschappelijk || '')} ${SOORT_BADGE[s.soort] || ''}</div>
      </div>
      <div class="label">Kenmerken</div>
      <p>${esc(s.kenmerken || s.omschrijving || '')}</p>
      ${aasBlokFor(s)}
      <div class="label">Beste wateren</div>
      ${waterLijst(s.habitat_types)}
      <div class="label">Kans per maand</div>
      ${maandbalk(s.maanden)}
    </div>`;
}

// ---- Vergroot-scherm (modal) ----
function openSoortModal(s) {
  const kansNu = s.kans_deze_maand || (s.maanden.find(m => m.maand === NU_MAAND) || {}).kans;
  let overlay = document.getElementById('soortModal');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'soortModal';
    overlay.className = 'modal-overlay';
    overlay.addEventListener('click', (e) => { if (e.target === overlay) sluitSoortModal(); });
    document.body.appendChild(overlay);
  }
  overlay.innerHTML = `
    <div class="modal-kaart" role="dialog" aria-modal="true">
      <button class="modal-sluit" aria-label="Sluiten" onclick="sluitSoortModal()">×</button>
      <div class="modal-banner">${fotoEl(s, 'modal-foto')}</div>
      <h2>${esc(s.naam)} ${kansNu ? kansPill(kansNu) : ''}</h2>
      <div class="modal-wet">${esc(s.wetenschappelijk || '')} ${SOORT_BADGE[s.soort] || ''}</div>

      <div class="label">Kenmerken — waaraan herken je 'm</div>
      <p>${esc(s.kenmerken || s.omschrijving || '')}</p>

      ${aasBlokFor(s)}

      <div class="label">Beste wateren</div>
      ${waterLijst(s.habitat_types)}

      ${s.technieken ? `<div class="label">Techniek</div><p>${esc(s.technieken)}</p>` : ''}

      <div class="label">Kans per maand</div>
      ${maandbalk(s.maanden)}
      <p class="legenda">
        <span><span class="dot" style="background:var(--hoog)"></span>goed</span>
        <span><span class="dot" style="background:var(--gemiddeld)"></span>gemiddeld</span>
        <span><span class="dot" style="background:var(--laag)"></span>slecht</span>
        <span><span class="dot" style="background:#7b8794"></span>gesloten tijd</span>
        — huidige maand omkaderd
      </p>
    </div>`;
  overlay.classList.add('open');
  document.body.style.overflow = 'hidden';
}

function sluitSoortModal() {
  const overlay = document.getElementById('soortModal');
  if (overlay) overlay.classList.remove('open');
  document.body.style.overflow = '';
}

// Klik op een vis-kopje -> modal; Esc sluit.
document.addEventListener('click', (e) => {
  const kaart = e.target.closest('.soort.klikbaar');
  if (kaart && kaart.dataset.soortId && SOORT_REGISTER[kaart.dataset.soortId]) {
    openSoortModal(SOORT_REGISTER[kaart.dataset.soortId]);
  }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') sluitSoortModal(); });

async function fetchJSON(url, opts) {
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}
