'use strict';

const STORAGE_KEY = 'visgids_vangsten';

function laadVangsten() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || []; }
  catch (_) { return []; }
}
function slaOp(lijst) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(lijst)); } catch (_) {}
}

let allesoorten = [];

// Soorten ophalen voor het dropdown-menu
fetch('/api/species')
  .then(r => r.json())
  .then(data => {
    allesoorten = (data.soorten || []).map(s => s.naam).sort();
    const sel = document.getElementById('fVis');
    const filterSel = document.getElementById('filterSoort');
    sel.innerHTML = '<option value="">-- kies een soort --</option>';
    for (const n of allesoorten) {
      sel.innerHTML += `<option value="${esc(n)}">${esc(n)}</option>`;
      filterSel.innerHTML += `<option value="${esc(n)}">${esc(n)}</option>`;
    }
  })
  .catch(() => {});

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// --- Render ---
function render() {
  const lijst = laadVangsten();
  const zoek = document.getElementById('filterZoek').value.toLowerCase();
  const soort = document.getElementById('filterSoort').value;
  const periode = parseInt(document.getElementById('filterPeriode').value) || 0;
  const nu = Date.now();

  const gefilterd = lijst.filter(v => {
    if (zoek && !v.vis.toLowerCase().includes(zoek) && !(v.water || '').toLowerCase().includes(zoek)) return false;
    if (soort && v.vis !== soort) return false;
    if (periode) {
      const d = new Date(v.datum).getTime();
      if (nu - d > periode * 86400000) return false;
    }
    return true;
  }).sort((a, b) => b.datum.localeCompare(a.datum));

  const container = document.getElementById('lijst');
  const leeg = document.getElementById('leeg');

  if (!lijst.length) {
    container.innerHTML = '';
    leeg.hidden = false;
    document.getElementById('stats').innerHTML = '';
    return;
  }
  leeg.hidden = true;

  // Stats
  const uniekeSoorten = new Set(lijst.map(v => v.vis));
  const grootsteLengte = Math.max(0, ...lijst.map(v => v.lengte || 0));
  document.getElementById('stats').innerHTML = `
    <div class="stat"><span class="stat-nr">${lijst.length}</span><span class="stat-label">vangsten</span></div>
    <div class="stat"><span class="stat-nr">${uniekeSoorten.size}</span><span class="stat-label">soorten</span></div>
    <div class="stat"><span class="stat-nr">${grootsteLengte ? grootsteLengte + ' cm' : '—'}</span><span class="stat-label">grootste</span></div>
  `;

  if (!gefilterd.length) {
    container.innerHTML = '<p class="muted" style="text-align:center;padding:20px;">Geen vangsten gevonden voor dit filter.</p>';
    return;
  }

  container.innerHTML = gefilterd.map(v => {
    const d = new Date(v.datum + (v.tijd ? 'T' + v.tijd : ''));
    const datumTxt = d.toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });
    const tijdTxt = v.tijd || '';
    const details = [
      v.lengte ? v.lengte + ' cm' : '',
      v.gewicht ? v.gewicht + ' g' : '',
      v.aas ? 'Aas: ' + esc(v.aas) : '',
    ].filter(Boolean).join(' · ');

    return `
      <div class="vangst-kaart" data-id="${esc(v.id)}">
        <div class="vangst-hoofd">
          <div class="vangst-info">
            <h3>${esc(v.vis)}</h3>
            <div class="vangst-meta">${esc(v.water)} · ${datumTxt}${tijdTxt ? ' ' + tijdTxt : ''}</div>
            ${details ? `<div class="vangst-details">${details}</div>` : ''}
            ${v.notities ? `<div class="vangst-notities">${esc(v.notities)}</div>` : ''}
          </div>
          <div class="vangst-acties">
            <button class="btn-icon" title="Bewerken" onclick="bewerkVangst('${v.id}')">✏️</button>
            <button class="btn-icon" title="Verwijderen" onclick="verwijderVangst('${v.id}')">🗑️</button>
          </div>
        </div>
      </div>`;
  }).join('');
}

// --- Formulier ---
function openForm(vangst) {
  document.getElementById('formTitel').textContent = vangst ? 'Vangst bewerken' : 'Nieuwe vangst';
  document.getElementById('vangstId').value = vangst ? vangst.id : '';
  document.getElementById('fVis').value = vangst ? vangst.vis : '';
  document.getElementById('fWater').value = vangst ? vangst.water : '';
  document.getElementById('fDatum').value = vangst ? vangst.datum : new Date().toISOString().slice(0, 10);
  document.getElementById('fTijd').value = vangst ? vangst.tijd || '' : '';
  document.getElementById('fLengte').value = vangst ? vangst.lengte || '' : '';
  document.getElementById('fGewicht').value = vangst ? vangst.gewicht || '' : '';
  document.getElementById('fAas').value = vangst ? vangst.aas || '' : '';
  document.getElementById('fNotities').value = vangst ? vangst.notities || '' : '';
  document.getElementById('formModal').classList.add('open');
  document.body.style.overflow = 'hidden';
}

function sluitForm() {
  document.getElementById('formModal').classList.remove('open');
  document.body.style.overflow = '';
}

function bewerkVangst(id) {
  const v = laadVangsten().find(x => x.id === id);
  if (v) openForm(v);
}

function verwijderVangst(id) {
  if (!confirm('Weet je zeker dat je deze vangst wilt verwijderen?')) return;
  const lijst = laadVangsten().filter(x => x.id !== id);
  slaOp(lijst);
  render();
}

document.getElementById('vangstForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const id = document.getElementById('vangstId').value || Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const vangst = {
    id,
    vis: document.getElementById('fVis').value,
    water: document.getElementById('fWater').value,
    datum: document.getElementById('fDatum').value,
    tijd: document.getElementById('fTijd').value || '',
    lengte: parseInt(document.getElementById('fLengte').value) || null,
    gewicht: parseInt(document.getElementById('fGewicht').value) || null,
    aas: document.getElementById('fAas').value.trim(),
    notities: document.getElementById('fNotities').value.trim(),
  };
  const lijst = laadVangsten();
  const idx = lijst.findIndex(x => x.id === id);
  if (idx >= 0) lijst[idx] = vangst; else lijst.push(vangst);
  slaOp(lijst);
  sluitForm();
  render();
});

document.getElementById('nieuweVangst').addEventListener('click', () => openForm(null));
document.getElementById('filterZoek').addEventListener('input', render);
document.getElementById('filterSoort').addEventListener('change', render);
document.getElementById('filterPeriode').addEventListener('change', render);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') sluitForm(); });

render();
