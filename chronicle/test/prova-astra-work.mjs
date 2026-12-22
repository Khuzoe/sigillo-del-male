// Offline trial. Input is a single Work reply, never a path supplied by the model.
// node chronicle/test/prova-astra-work.mjs risposta.txt campagna AAAA-MM-GG durata-in-secondi nuova-cartella
import {readFileSync, writeFileSync, mkdirSync, statSync} from 'node:fs';
import {resolve, join} from 'node:path';
import assert from 'node:assert/strict';
import {Engine} from '../core/engine.mjs';
import {narrative} from '../core/narrative.mjs';
import {markdown, diary} from '../core/export.mjs';
import {validId} from '../core/config.mjs';

const [reply, campaignId, playedOn, seconds, folder] = process.argv.slice(2);
const duration = Number(seconds);
if (!reply || !validId(campaignId) || !/^\d{4}-\d\d-\d\d$/.test(playedOn)
    || !Number.isFinite(duration) || duration <= 0 || !folder) {
  throw Error('Indica risposta, campagna, data, durata in secondi e una nuova cartella di prova.');
}
assert.ok(statSync(reply).size <= 1024 * 1024, 'Risposta troppo grande.');
const raw = readFileSync(reply, 'utf8').replace(/^\uFEFF/, '').trim();
const block = /^\x60{3}(?:json)?\s*([\s\S]+?)\s*\x60{3}$/i.exec(raw);
const data = JSON.parse(block ? block[1] : raw);
if (!['parziale', 'completo'].includes(data.esito) || !data.draft?.scenes?.length) {
  throw Error('Nessuna bozza utilizzabile. Controlla la copertura della registrazione.');
}
const draft = narrative(data.draft);
assert.ok(Array.isArray(data.riscontri) && typeof data.limiti === 'string');
const times = data.riscontri.map(r => r.secondi);
const timing = times.every((t, i) => Number.isInteger(t) && t >= 0 && t <= duration
  && (i === 0 || t > times[i-1]) && typeof data.riscontri[i].evento === 'string'
  && data.riscontri[i].evento.trim());
const audit = {
  esitoDichiarato:data.esito, limiti:data.limiti, riscontri:data.riscontri,
  tempiInOrdineEntroDurata: timing && times.length > 0,
  riferimentiPerTerzo:[0,1,2].map(n => times.filter(t => t >= duration*n/3 &&
    (n === 2 ? t <= duration : t < duration*(n+1)/3)).length)
};
// A timestamp is a clue for review. It cannot certify that the recording was heard.
if (data.esito !== 'completo' || data.limiti.trim() || !timing || !times.length) {
  draft.questions.push('Verifica la copertura audio prima di confermare. ' + data.limiti);
}
const out = resolve(folder);
mkdirSync(out); // No overwrites or access to a pre-existing Chronicle installation.
const save = (name, body) => writeFileSync(join(out,name),body,{flag:'wx',mode:0o600});
const saveJSON = (name, value) => save(name,JSON.stringify(value,null,2)+'\n');
const reject = async () => { throw Error('Servizio esterno disabilitato durante la prova.'); };
globalThis.fetch = reject;
const engine = new Engine(join(out,'archivio-prova'), {
  transcribe:reject, analyze:reject, publish:reject, sync:reject, fetchProfiles:reject
});
try {
  const db = engine.db(campaignId);
  const campaign = engine.config.campaigns.find(c => c.id === campaignId);
  saveJSON('bozza.json', {campaignId,playedOn,draft});
  const input = {campaignId,playedOn,tracks:[{path:join(out,'bozza.json')}]};
  const first = await engine.ingest(input);
  const {record,issues,state} = engine.detail(db,first.id);
  assert.equal(first.duplicate,false);
  assert.equal(state,'review');
  const repeated = await engine.ingest(input);
  assert.equal(repeated.duplicate,true);
  assert.equal(db.jobs().length,1);
  assert.equal(db.records().length,0);
  const report = {...audit, stato:state, duplicatoRiconosciuto:repeated.duplicate,
    scene:record.scenes.length, piste:record.threads.length, scadenze:record.deadlines.length,
    collegamenti:record.links.map(l => l.name), avvisi:issues};
  saveJSON('verifica.json',report);
  save('diario.md',markdown(record));
  save('diario.pdf',await diary(record,'Bozza di prova · '+campaign.name));
  console.log(JSON.stringify({...report,riscontri:times}));
} finally {
  engine.close();
}
