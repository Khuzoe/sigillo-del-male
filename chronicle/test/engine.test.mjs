import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { serve } from '../server.mjs';
import { issuePlayerCode } from '../core/player-links.mjs';

const campaignId = 'lago-di-prova', otherId = 'mare-di-prova';
const playedOn = '2026-03-08';
const npc = { type: 'npc', id: 'm1', name: 'Mirana', text: 'Custode del faro di vetro.' };
const topic = 'Chi ha spento il faro?';
const transcript = () => ({
  segments: [{ start: 4, end: 9, speaker: 'Elda', text: 'Mirana ha visto le impronte sul molo.' }],
  warnings: []
});
function draft(resolved = false) {
  const text = resolved ? 'Mirana confessa di avere spento il faro.' : 'Mirana ha trovato impronte sul molo.';
  return {
    title: resolved ? 'La confessione' : 'Nel buio', teaser: text, party: ['Elda'], questions: [],
    scenes: [{ id: 's', type: 'discovery', title: 'Al molo', present: ['Mirana'], mentioned: [], text }],
    threads: [{ id: 't', ref: 's', kind: resolved ? 'resolution' : 'open', by: 'Mirana',
      about: ['Mirana'], text, topic, status: resolved ? 'resolved' : 'open' }],
    resume: { where: 'Il molo', situation: 'Il gruppo torna al faro.' }, deadlines: []
  };
}

// Real HTTP, uploads, SQLite files, queue and approval. The service boundary
// is entirely offline. Even accidental calls to a remote URL fail locally.
async function fixture(t, overrides = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'khuzoe-engine-'));
  const calls = [];
  const services = {
    transcribe: async () => transcript(),
    sync: async db => {
      calls.push('sync');
      db.set('online', [npc]);
      db.set('canEdit', true);
      return { warnings: [] };
    },
    fetchProfiles: async () => calls.push('profiles'),
    analyze: async () => { calls.push('analyze'); return draft(); },
    publish: async (db, token, job, record) => {
      calls.push(record ? 'publish' : 'undoWiki');
      assert.equal(token, 'wiki-fixture');
      assert.equal(db.id, job.campaignId);
      if (record) assert.deepEqual(record, db.records().find(r => r.id === job.id));
      return job.revision + 1;
    },
    ...overrides
  };
  let app;
  t.after(async () => {
    await app?.close();
    rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  const webFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url, options) => {
    assert.equal(new URL(url).origin, new URL(app.url).origin, 'Solo il server locale di prova è ammesso');
    return webFetch(url, options);
  });
  async function boot() {
    app = await serve({ services, directory, port: 0 });
    const temporary = new Map();
    app.engine.vault = {
      has: k => temporary.has(k), get: k => temporary.get(k) || '',
      set: (k, v) => v ? temporary.set(k, v) : temporary.delete(k)
    };
  }
  await boot();
  function request(path, body, options = {}) {
    const { origin, hash } = new URL(app.url);
    const { headers, ...extra } = options;
    const data = typeof body === 'object' && !Buffer.isBuffer(body) ? JSON.stringify(body) : body;
    return fetch(origin + path, { method: 'POST', body: data, redirect: 'error', ...extra,
      headers: { authorization: 'Bearer ' + hash.slice(1), origin, 'content-type': 'application/json', ...headers } });
  }
  async function api(action, body = {}, error) {
    const response = await request('/api', { campaignId, action, ...body });
    const data = await response.json();
    if (error) {
      assert.ok(!response.ok, action + ' doveva essere respinto');
      assert.match(data.error, error);
    } else assert.equal(response.status, 200, action + ' · ' + (data.error || response.status));
    return data;
  }
  async function upload(data, ext = '.wav', id = campaignId) {
    const response = await request('/upload', data, { headers: { 'x-ext': ext, 'x-campaign': id } });
    const result = await response.json();
    assert.equal(response.status, 200, result.error);
    return { key: result.key };
  }
  async function ingest(data, ext, params = {}) {
    const file = await upload(data, ext, params.campaignId);
    const result = await api('ingest', { files: [file], playedOn, ...params });
    await app.engine.queue;
    return result.id;
  }
  assert.equal((await api('newCampaign', { name: 'Lago di prova' })).selected, campaignId);
  assert.equal((await api('newCampaign', { name: 'Mare di prova' })).selected, otherId);
  await api('select');
  return {
    api, request, upload, ingest, calls, directory,
    get engine() { return app.engine; },
    get db() { return app.engine.db(campaignId); },
    async restart() { await app.close(); app = null; await boot(); }
  };
}

test('giocatore Foundry · codice monouso, riavvio, isolamento per mondo e revoca locale', async t => {
  const f = await fixture(t);
  const operatorId = '12345678901234567';
  const settings = { operators: [operatorId], members: [{ name: 'Andre', discordId: operatorId, character: 'PG' }] };
  await f.api('settings', { settings, token: 'test-bot' });
  const identity = { worldId: 'stesso-mondo', userId: 'account1' };
  let cookie = '';
  const player = (action, params = {}, headers = {}) => f.request('/player/control', { action, ...identity, ...params },
    { headers: { authorization: '', 'x-chronicle': 'player', cookie, ...headers } });
  assert.equal((await f.request('/api', { campaignId, action: 'playerCode', operatorId }, { headers: { authorization: '' } })).status, 403);
  await f.api('playerCode', { operatorId: '9999' }, /operatore/i);
  const expired = issuePlayerCode(f.engine, campaignId, operatorId, Date.now() - 610000);
  assert.equal((await player('pair', { code: expired.code })).ok, false);
  const { code } = await f.api('playerCode', { operatorId });
  assert.equal((await player('pair', { code }, { origin: 'http://203.0.113.8:30000' })).ok, false);
  assert.equal((await player('pair', { code }, { 'sec-fetch-site': 'cross-site' })).ok, false);
  assert.equal((await player('pair', { code }, { 'x-chronicle': '' })).status, 403);
  assert.equal((await player('pair', { code, campaignId: otherId })).ok, false);
  assert.equal((await player('pair', { code, worldId: '' })).ok, false);
  const paired = await player('pair', { code });
  assert.equal((await paired.json()).name, 'Lago di prova');
  const header = paired.headers.get('set-cookie');
  assert.match(header, /Path=\/player\/control;.*HttpOnly; SameSite=Strict/);
  assert.equal(paired.headers.get('access-control-allow-origin'), null);
  assert.equal((await player('pair', { code })).ok, false);
  assert.equal((await (await player('status')).json()).paired, false);
  assert.equal((await player('start', { consent: true })).ok, false);
  cookie = header.split(';')[0];
  const info = await f.api('info');
  assert.deepEqual(info.playerOptions.find(c => c.id === campaignId).link, { ...identity, operatorId });
  assert.ok(!JSON.stringify(info).includes('digest'));
  const persisted = readFileSync(join(f.directory, 'config.json'), 'utf8');
  for (const secret of [cookie.split('=')[1], code]) assert.ok(!persisted.includes(secret));
  await f.restart();
  assert.equal((await (await player('status')).json()).paired, true);
  assert.equal((await (await player('status', { userId: 'other' })).json()).paired, false);
  assert.equal((await (await player('status', { worldId: 'other' })).json()).paired, false);
  assert.equal((await player('status', { campaignId: otherId })).ok, false);
  assert.equal((await player('publish')).ok, false);
  assert.equal((await player('context', { entities: [npc], gameDate: '935-2-10' })).ok, true);
  assert.deepEqual(f.db.get('foundry'), [{ ...npc, text: '' }]);
  assert.equal(f.engine.db(otherId).get('foundry', null), null);
  await f.api('settings', { settings: { ...settings, operators: [] } });
  assert.equal((await player('status')).ok, false);
  await f.api('settings', { settings });
  await f.api('revokePlayer');
  assert.equal((await (await player('status')).json()).paired, false);
  assert.equal((await player('context', { entities: [] })).ok, false);
});

test('il cambio di campagna richiede un bot libero, consenso e presenza nel vocale del giocatore', async t => {
  const f = await fixture(t);
  const operatorId = '12345678901234567';
  const settings = { operators: [operatorId], members: [{ name: 'Andre', discordId: operatorId, character: 'PG' }] };
  await f.api('settings', { settings, token: 'test-bot' });
  const { code } = await f.api('playerCode', { operatorId });
  const actions = [];
  let state = { campaignId: otherId, state: 'paused', id: 'existing', connected: true };
  f.engine.connect = async id => { actions.push('connect/' + id); state = { campaignId: id, state: 'ready', connected: true, present: [] }; };
  Object.assign(f.engine.recorder, {
    status: () => state,
    disconnect: async () => { actions.push('disconnect'); state = { state: 'offline' }; },
    start: async () => { actions.push('start'); state.state = 'recording'; state.id = 'new'; },
    pause: async () => { actions.push('pause'); state.state = 'paused'; },
    resume: async () => { actions.push('resume'); state.state = 'recording'; },
    stop: async () => { actions.push('stop'); state.state = 'ready'; state.id = ''; }
  });
  let cookie = '';
  const send = (action, params = {}) => f.request('/player/control', { worldId: 'mondo', userId: 'account1', action, ...params },
    { headers: { authorization: '', 'x-chronicle': 'player', cookie } });
  const pair = await send('pair', { code });
  cookie = pair.headers.get('set-cookie').split(';')[0];
  assert.equal((await pair.json()).state, 'blocked');
  for (const action of ['start', 'stop', 'pause', 'resume', 'context']) {
    assert.equal((await send(action, { consent: true })).ok, false);
  }
  state.state = 'ready'; state.id = '';
  assert.equal((await (await send('status')).json()).switchOnStart, true);
  assert.equal((await send('start')).ok, false);
  assert.deepEqual(actions, []);
  assert.match((await (await send('start', { consent: true })).json()).error, /vocale/);
  assert.deepEqual(actions, ['disconnect', 'connect/' + campaignId]);
  state.present = [operatorId];
  const started = await (await send('start', { consent: true, gameDate: '934-12-16' })).json();
  assert.equal(started.state, 'recording');
  assert.equal(started.present, undefined);
  assert.equal(f.db.get('recordingDate'), '934-12-16');
  assert.equal((await send('pause')).ok, true);
  state.present = [];
  assert.equal((await send('resume')).ok, false);
  state.present = [operatorId];
  assert.equal((await send('resume')).ok, true);
  state.present = [];
  assert.equal((await send('stop')).ok, true);
  assert.deepEqual(actions, ['disconnect', 'connect/' + campaignId, 'start', 'pause', 'resume', 'stop']);
});

test('accesso locale e Foundry richiedono origini e autorizzazioni distinte per campagna', async t => {
  const { request, api, engine, db } = await fixture(t);
  const origin = 'http://127.0.0.1:30000';
  const body = { action: 'info', campaignId };
  const denied = await request('/api', body, { headers: { authorization: '' } });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('cache-control'), 'no-store');
  const foreign = await request('/api', body, { headers: { origin } });
  assert.ok(!foreign.ok);
  assert.equal(foreign.headers.get('access-control-allow-origin'), null);
  await api('pair', {}, /origine/i);
  await api('settings', { settings: { origin: origin + '/game' } });
  const { secret } = await api('pair');
  const headers = { origin, authorization: 'Bearer ' + secret };
  const preflight = await request('/foundry', undefined, { method: 'OPTIONS', headers: { origin } });
  assert.ok(preflight.ok);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
  assert.match(preflight.headers.get('access-control-allow-methods'), /POST/);
  assert.match(preflight.headers.get('access-control-allow-headers'), /Authorization/i);
  const foundry = (action, fields = {}, custom = {}) =>
    request('/foundry', { campaignId, action, ...fields }, { headers: { ...headers, ...custom } });
  const wrongOrigin = await foundry('status', {}, { origin: 'http://127.0.0.1:30001' });
  assert.ok(!wrongOrigin.ok);
  assert.equal(wrongOrigin.headers.get('access-control-allow-origin'), null);
  assert.ok(!(await foundry('status', {}, { authorization: '' })).ok);
  assert.ok(!(await foundry('status', { campaignId: otherId })).ok);
  assert.ok(!(await foundry('publish')).ok);
  const response = await foundry('context', { gameDate: '935-2-10',
    entities: [{ ...npc, inventory: ['torcia'], stats: { hp: 12 } }, { type: 'combat', name: 'X', id: '9' }] });
  assert.equal((await response.json()).ok, true);
  assert.deepEqual(db.get('foundry'), [{ ...npc, text: '' }]);
  assert.equal((await api('info')).clock, '935-2-10');
  assert.ok(!JSON.stringify(await api('info')).includes(secret));
  assert.ok(!readFileSync(join(engine.root, 'config.json'), 'utf8').includes(secret));
  const actions = [];
  const recorder = engine.recorder;
  Object.assign(recorder, {
    status: () => ({ state: 'ready', connected: true, campaignId, elapsed: 0 }),
    ...Object.fromEntries(['start', 'pause', 'resume', 'stop'].map(key => [key, async () => actions.push(key)]))
  });
  await api('select', { campaignId: otherId }, /bot/i);
  for (const command of ['start', 'pause', 'resume', 'stop']) {
    assert.ok((await foundry(command, { gameDate: '935-2-11' })).ok);
  }
  assert.deepEqual(actions, ['start', 'pause', 'resume', 'stop']);
  await api('forget', { which: 'pair' });
  assert.ok(!(await foundry('status')).ok);
});

test('importazioni isolate, duplicati indipendenti dall’ordine e accesso ai soli file della campagna', async t => {
  const { api, request, upload, engine, db } = await fixture(t);
  await api('newCampaign', { name: 'Làgo di Prova' }, /utilizzato/);
  await api('info', { campaignId: 'campagna-inesistente' }, /Campagna/);
  await api('settings', { media: { model: 'relativo.bin' } }, /assoluto/);
  await api('settings', { settings: { autoPublish: true } }, /analisi/);
  await api('sync', {}, /Accedi/);
  assert.ok(!(await request('/upload', 'file', { headers: { 'x-campaign': campaignId, 'x-ext': '.exe' } })).ok);
  const files = [await upload('voce A'), await upload('voce B')];
  await api('ingest', { campaignId: otherId, files }, /Sorgente/);
  await api('ingest', { files, playedOn: '2026-02-31' }, /data/);
  const { id, duplicate } = await api('ingest', { files, playedOn });
  await engine.queue;
  assert.equal(duplicate, false);
  await api('ingest', { files }, /Sorgente/);
  const reverse = [await upload('voce B'), await upload('voce A')];
  assert.deepEqual(await api('ingest', { files: reverse, playedOn }), { id, duplicate: true });
  assert.equal(readdirSync(join(db.path, 'Importazioni')).length, 2);
  assert.equal(db.jobs().length, 1);
  assert.equal((await api('info', { campaignId: otherId })).jobs.length, 0);
  await api('detail', { id, campaignId: otherId }, /trovata/);
  const diary = await upload({ campaignId: otherId, draft: draft() }, '.json');
  await api('ingest', { files: [diary] }, /campagna/);
  assert.throws(() => db.save({ id, campaignId: otherId }), /Campagna/);
  assert.throws(() => db.put({ id, campaignId: otherId }), /Campagna/);
});

test('da traccia unica a wiki con correzione voci, revisione, conflitto e annullamenti separati', async t => {
  let analyzed;
  const fixtureData = await fixture(t, {
    transcribe: async ({ tracks, onProgress }) => {
      assert.equal(tracks.length, 1);
      onProgress('Voce unica');
      return { segments: [{ ...transcript().segments[0], speaker: 'SPEAKER_00' }] };
    },
    analyze: async (job, context) => {
      analyzed = { job: structuredClone(job), context };
      return draft();
    }
  });
  const { engine, api, db, calls, ingest } = fixtureData;
  const id = await ingest('registrazione unica');
  const first = await api('detail', { id });
  assert.equal(first.state, 'transcript');
  assert.ok(!('path' in first.tracks[0]));
  await api('transcript', { id, edits: [{ index: 10, text: 'fuori indice' }] }, /Segmento/);
  await api('transcript', { id, version: first.updatedAt, speakers: { SPEAKER_00: 'Elda' },
    edits: [{ index: 0, text: 'Il custode si chiama Mirana.' }], gameDate: '935-2-1' });
  await api('analyze', { id, version: 'precedente' }, /cambiata/);
  engine.vault.set('wiki-' + campaignId, 'wiki-fixture');
  await api('analyze', { id });
  await engine.queue;
  assert.deepEqual(calls, ['sync', 'profiles']);
  assert.equal(analyzed.job.speakers.SPEAKER_00, 'Elda');
  assert.equal(analyzed.job.segments[0].text, 'Il custode si chiama Mirana.');
  assert.ok(analyzed.context.riferimenti.some(i => i.nome === npc.name));
  const review = await api('detail', { id });
  assert.equal(review.state, 'review');
  assert.equal(review.record.gameDate, '935-2-1');
  assert.equal(review.record.links[0].id, npc.id);
  await api('publish', { id }, /Approva/);
  const approved = await api('approve', { id });
  assert.equal(approved.state, 'approved');
  assert.equal(approved.history.length, 1);
  assert.deepEqual(db.records(), [approved.record]);
  const published = await api('publish', { id });
  assert.equal(published.revision, 1);
  assert.equal(published.state, 'published');
  const reverted = await api('undoWiki', { id });
  assert.equal(reverted.state, 'approved');
  assert.equal(reverted.revision, 2);
  assert.deepEqual(db.records(), [approved.record]);
  assert.deepEqual(calls.slice(-2), ['publish', 'undoWiki']);
  const amended = { ...review.draft, title: 'Le impronte ricompaiono' };
  await api('draft', { id, draft: amended });
  await api('publish', { id }, /Approva/);
  await api('approve', { id });
  engine.api.publish = async () => { throw Error('Conflitto di revisione'); };
  await api('publish', { id }, /Conflitto/);
  assert.equal(db.job(id).state, 'approved');
  assert.equal(db.job(id).revision, 2);
  assert.equal(db.records()[0].title, amended.title);
  const previous = await api('undo', { id });
  assert.deepEqual(previous.record, approved.record);
  assert.deepEqual(db.records(), [approved.record]);
  assert.equal((await api('undo', { id })).state, 'review');
  assert.deepEqual(db.records(), []);
  await api('undo', { id }, /Nessuna versione/);
});

test('memoria persistente, piste aperte e risolte, alias e ripristino da una transazione fallita', async t => {
  const f = await fixture(t);
  const { api, ingest } = f;
  f.db.set('online', [npc]);
  await api('alias', { aliases: { 'La Custòde': 'Mirana', vuoto: '' } });
  const id = await ingest({ campaignId, playedOn, draft: draft() }, '.json');
  assert.equal((await api('detail', { id })).state, 'review');
  const numeric = draft();
  numeric.scenes[0].text = 'Un colpo infligge 24 danni.';
  await api('draft', { id, draft: numeric });
  await api('approve', { id }, /combattimento/);
  assert.equal(f.db.records().length, 0);
  await api('draft', { id, draft: draft() });
  await api('approve', { id });
  await api('publish', { id }, /Accedi/);
  const { file } = await api('backup');
  const snapshot = new DatabaseSync(file, { readOnly: true });
  try {
    const saved = snapshot.prepare('select body from memory where id = ?').get(id);
    assert.deepEqual(JSON.parse(saved.body), f.db.records()[0]);
  } finally { snapshot.close(); }
  assert.throws(() => f.db.atomic(() => {
    f.db.set('online', []);
    f.db.put({ campaignId: otherId, id });
  }), /Campagna/);
  assert.deepEqual(f.db.get('online'), [npc]);
  await f.restart();
  assert.equal(f.engine.config.selected, campaignId);
  const lookup = await api('memory', { query: 'la custode', type: 'npc' });
  assert.equal(lookup.hits[0].id, npc.id);
  assert.equal((await api('memory', { campaignId: otherId, type: 'open' })).total, 0);
  const before = f.db.context('La custode rivela il colpevole.');
  assert.deepEqual(before.piste.map(p => p.nome), [topic]);
  assert.equal(before.ultime[0].nome, draft().title);
  assert.equal(before.glossario['la custode'], 'Mirana');
  const next = await ingest({ campaignId, playedOn: '2026-10-25', draft: draft(true) }, '.json');
  const review = await api('detail', { id: next });
  assert.ok(review.issues.some(issue => /prova/.test(issue)));
  await api('approve', { id: next });
  assert.deepEqual(f.db.context('faro').piste, []);
  assert.equal(f.db.context('faro', next).piste[0].nome, topic);
  assert.equal((await api('memory', { type: 'resolution', query: 'faro' })).hits[0].sessionId, next);
  await api('undo', { id: next });
  assert.equal(f.db.context('faro').piste[0].nome, topic);
});

test('annullamento, errore di trascrizione e ripresa dopo interruzione mantengono utilizzabile la coda', async t => {
  const f = await fixture(t, {
    transcribe: async ({ signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    })
  });
  const { api, upload } = f;
  const first = await api('ingest', { files: [await upload('in corso')] });
  const second = await api('ingest', { files: [await upload('in coda')] });
  assert.equal((await api('detail', first)).state, 'transcribing');
  assert.equal((await api('detail', second)).state, 'queued');
  await api('approve', first, /in corso/);
  await api('cancel', second);
  await api('cancel', first);
  await f.engine.queue;
  for (const job of [first, second]) assert.equal((await api('detail', job)).state, 'interrupted');
  assert.equal(f.engine.pending.size, 0);
  f.engine.api.transcribe = async () => ({ segments: [] });
  await api('transcribe', first);
  await f.engine.queue;
  const failed = await api('detail', first);
  assert.equal(failed.state, 'error');
  assert.match(failed.message, /dialogo/);
  f.engine.api.transcribe = transcript;
  await api('transcribe', first);
  await f.engine.queue;
  assert.equal((await api('detail', first)).state, 'transcript');
  f.db.save({ ...f.db.job(second.id), state: 'publishing' });
  await f.restart();
  assert.equal((await api('detail', second)).state, 'interrupted');
  assert.equal((await api('detail', first)).segments.length, 1);
});

test('automazione Discord limitata alle sessioni chiare e sincronizzate con permesso di scrittura', async t => {
  const f = await fixture(t);
  const { api, calls, engine, db, directory } = f;
  engine.vault.set('wiki-' + campaignId, 'wiki-fixture');
  await api('settings', { settings: { autoAnalyze: true, autoPublish: true } });
  let number = 0;
  async function recording() {
    const date = '2026-05-' + String(++number).padStart(2, '0');
    const path = join(directory, 'audio-' + date + '.wav');
    writeFileSync(path, 'fixture ' + date);
    const { id } = await engine.ingest({ campaignId, playedOn: date, automatic: true,
      tracks: [{ path, name: 'Giocatrice', character: 'Elda' }], notes: [{ start: 5, text: 'Una confessione' }] });
    await engine.queue;
    return db.job(id);
  }
  const clean = await recording();
  assert.equal(clean.state, 'published', clean.message);
  assert.deepEqual(calls, ['sync', 'profiles', 'analyze', 'publish']);
  assert.equal(db.history(clean.id).length, 1);
  assert.equal(clean.revision, 1);
  const manual = await f.ingest('Importazione manuale', '.wav', { playedOn: '2026-05-15' });
  assert.equal(db.job(manual).state, 'review');
  engine.api.transcribe = async () => ({ ...transcript(), warnings: ['Una traccia è interrotta.'] });
  assert.equal((await recording()).state, 'transcript');
  engine.api.transcribe = async () => ({ segments: [{ ...transcript().segments[0], speaker: 'SPEAKER_01' }] });
  assert.equal((await recording()).state, 'transcript');
  engine.api.transcribe = transcript;
  engine.api.analyze = async () => draft(true);
  assert.equal((await recording()).state, 'review');
  engine.api.analyze = async () => draft();
  engine.api.sync = async db => { db.set('canEdit', false); return { warnings: [] }; };
  const readonly = await recording();
  assert.equal(readonly.state, 'review');
  assert.ok(readonly.warnings.length);
  engine.api.sync = async () => { throw Error('Rete non disponibile'); };
  const offline = await recording();
  assert.equal(offline.state, 'review');
  assert.match(offline.warnings[0], /locale/);
  assert.equal(calls.filter(action => action === 'publish').length, 1);
  assert.equal(db.records().length, 1);
});

test('arresto dal vassoio mentre si registra conserva le tracce prima di chiudere SQLite', async t => {
  let interrupted = false;
  const f = await fixture(t, {
    transcribe: ({ signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => { interrupted = true; reject(signal.reason); }, { once: true });
    })
  });
  const { directory, engine } = f;
  const path = join(directory, 'fine-sessione.wav');
  writeFileSync(path, 'ultima traccia');
  const events = [];
  let id;
  Object.assign(engine.recorder, {
    status: () => ({ id: 'sessione-attiva', campaignId, connected: true, state: 'recording' }),
    async stop() {
      events.push('stop');
      ({ id } = await engine.ingest({ campaignId, tracks: [{ path }], playedOn, automatic: true }));
    },
    async disconnect() { events.push('disconnect'); }
  });
  await f.restart();
  assert.deepEqual(events, ['stop', 'disconnect']);
  assert.equal(interrupted, true);
  assert.equal(engine.pending.size, 0);
  assert.equal(f.db.job(id).state, 'interrupted');
  assert.equal(readFileSync(f.db.job(id).tracks[0].path, 'utf8'), 'ultima traccia');
});
