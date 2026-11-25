'use strict';

// Herkent een vissoort op een foto met Groq (OpenAI-compatibele API, vision-model).
// De uitkomst wordt beperkt tot de soorten in onze database,
// met een percentage per soort. Vereist de omgevingsvariabele GROQ_API_KEY.

const { db } = require('./db');

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
// Multimodaal (vision) model op Groq; aanpasbaar via GROQ_MODEL. Llama 4 Scout is
// door Groq uitgefaseerd; qwen3.8-27b is nu het algemeen beschikbare vision-model.
const MODEL = process.env.GROQ_MODEL || 'qwen/qwen3.8-27b';

function heeftApiKey() {
  return !!process.env.GROQ_API_KEY;
}

function soortnamen() {
  return db.prepare('SELECT naam_nl FROM species ORDER BY naam_nl').all().map(r => r.naam_nl);
}

// Verrijkt de resultaten met onze eigen data (foto, link). Naam-match negeert hoofdletters.
function verrijk(resultaten) {
  const get = db.prepare(
    'SELECT id, naam_nl, naam_wetenschappelijk, afbeelding FROM species WHERE lower(naam_nl) = lower(?)'
  );
  return resultaten.map(r => {
    const s = get.get(String(r.soort || '').trim());
    return {
      soort: s ? s.naam_nl : r.soort,
      percentage: r.percentage,
      reden: r.reden,
      id: s ? s.id : null,
      wetenschappelijk: s ? s.naam_wetenschappelijk : null,
      afbeelding: s ? s.afbeelding : null,
    };
  });
}

// Haalt het eerste geldige JSON-object uit een tekst (verwijdert ```-fences enz.).
function parseJSON(tekst) {
  let t = String(tekst || '').trim();
  t = t.replace(/<think>[\s\S]*?<\/think>/gi, '').trim(); // redeneerstap van het model weg
  t = t.replace(/^```(?:json)?/i, '').replace(/```$/,'').trim();
  const start = t.indexOf('{');
  const eind = t.lastIndexOf('}');
  if (start !== -1 && eind !== -1) t = t.slice(start, eind + 1);
  return JSON.parse(t);
}

async function identificeer(base64, mediaType) {
  if (!heeftApiKey()) {
    const err = new Error('Geen GROQ_API_KEY ingesteld op de server.');
    err.code = 'NO_KEY';
    throw err;
  }

  const namen = soortnamen();
  const systeem = 'Je bent een ervaren Nederlandse visdeterminatie-expert. '
    + 'Je krijgt een foto en bepaalt welke zoetwatervissoort van Nederland het meest waarschijnlijk is. '
    + 'Kies UITSLUITEND uit de meegegeven lijst en gebruik exact die schrijfwijze. '
    + 'Antwoord ALLEEN met geldige JSON (geen uitleg eromheen).';

  const vraag = 'Welke vis is dit? Kies uit deze soorten:\n' + namen.join(', ')
    + '\n\nGeef JSON in dit formaat:\n'
    + '{"geen_vis": false, "resultaten": [{"soort": "<exacte naam uit de lijst>", '
    + '"percentage": <geheel getal>, "reden": "<korte reden op basis van zichtbare kenmerken>"}]}\n'
    + 'Geef 3 tot 5 soorten, hoogste percentage eerst, percentages samen ongeveer 100. '
    + 'Staat er geen vis op de foto, zet dan "geen_vis" op true en "resultaten" leeg.';

  let resp;
  try {
    resp = await fetch(GROQ_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.GROQ_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0.2,
        max_tokens: 2048,
        messages: [
          { role: 'system', content: systeem },
          {
            role: 'user',
            content: [
              { type: 'text', text: vraag },
              { type: 'image_url', image_url: { url: `data:${mediaType};base64,${base64}` } },
            ],
          },
        ],
      }),
    });
  } catch (e) {
    throw new Error('Kon Groq niet bereiken: ' + e.message);
  }

  if (resp.status === 401) throw new Error('GROQ_API_KEY is ongeldig of verlopen.');
  if (resp.status === 429) throw new Error('Groq-limiet bereikt (gratis tier). Probeer het zo opnieuw.');
  if (!resp.ok) {
    let detail = '';
    try { detail = (await resp.json()).error?.message || ''; } catch (_) {}
    throw new Error(`Groq-fout (HTTP ${resp.status})${detail ? ': ' + detail : ''}`);
  }

  const json = await resp.json();
  const tekst = json.choices?.[0]?.message?.content || '';
  let data;
  try { data = parseJSON(tekst); }
  catch (_) {
    const err = new Error('Onverwacht antwoord van het model.');
    err.code = 'PARSE';
    throw err;
  }

  const resultaten = (data.resultaten || [])
    .filter(r => r && r.soort)
    .map(r => ({ soort: r.soort, percentage: Number(r.percentage) || 0, reden: r.reden || '' }))
    .sort((a, b) => b.percentage - a.percentage)
    .slice(0, 5);

  return { geen_vis: !!data.geen_vis, resultaten: verrijk(resultaten) };
}

module.exports = { identificeer, heeftApiKey };
