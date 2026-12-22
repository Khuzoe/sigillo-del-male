import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameDate, narrativeNames, request } from '../scripts/bridge.mjs';
import { openPlayer } from '../scripts/player.mjs';

function fake() {
  const date = { year: 231, monthId: 'bruma', day: 32 };
  const modules = new Map([
    ['khuzoe-calendar', { api: { getClock: () => ({ date }), getDefinition: () => ({ months: [
      { id: 'fronde', days: 40 }, { id: 'bruma', days: 34 }
    ] }) } }],
    ['cripta-wiki-sync', { api: { calendar: { getContext: () => ({ campaignId: 'oltre-il-velo' }) } } }],
    ['khuzoe-chronicle', {}]
  ]);
  return {
    settings: { get: (_, id) => id === 'secret' ? 'test-code' : 'mago-folle' },
    user: { isGM: true }, modules,
    scenes: { active: { name: 'Stalla', id: 'scene', tokens: [] } },
    items: [{ id: 'key', name: 'Chiave', charges: 3 }],
    actors: [{ name: 'Eroe', id: 'hero', type: 'character', hp: 123,
      items: [{ id: 'spell', name: 'Magia', type: 'spell' }, { id: 'ring', type: 'loot', name: 'Anello' }] }]
  };
}
test('calendar, name-only context and loopback pairing', async () => {
  const g = fake();
  assert.equal(gameDate(g), '231-2-32');
  const names = narrativeNames(g);
  assert.deepEqual(names.map(e => e.name), ['Stalla', 'Eroe', 'Chiave', 'Anello']);
  const send = async (url, opts) => {
    assert.equal(url, 'http://127.0.0.1:47842/foundry');
    assert.equal(opts.headers.Authorization, 'Bearer test-code');
    assert.equal(opts.redirect, 'error');
    const body = JSON.parse(opts.body);
    assert.equal(body.campaignId, 'oltre-il-velo');
    assert.equal(body.gameDate, '231-2-32');
    assert.deepEqual(body.entities, names);
    assert.doesNotMatch(opts.body, /hp|charges|test-code/);
    return Response.json({ ok: true, connected: true, state: 'ready' });
  };
  await request(g, 'context', send);
  g.user.isGM = false;
  await assert.rejects(request(g, 'start', send), /Comando/);
});
test('manual campaign and empty game date with optional modules disabled', async () => {
  const g = fake();
  g.modules.clear();
  await request(g, 'start', async (_, opts) => {
    const body = JSON.parse(opts.body);
    assert.equal(body.campaignId, 'mago-folle');
    assert.equal(body.gameDate, '');
    return Response.json({ ok: true });
  });
  await request(g, 'status', async (_, opts) => {
    assert.deepEqual(JSON.parse(opts.body), { action: 'status', campaignId: 'mago-folle' });
    return Response.json({ ok: true });
  });
  await assert.rejects(request(g, 'invalid', () => assert.fail()), /Comando/);
});
test('Foundry v14 controls and local settings only', async () => {
  const callbacks = {};
  const g = fake();
  globalThis.Hooks = { on: (k, cb) => { callbacks[k] = cb; }, once: (k, cb) => { callbacks[k] = cb; } };
  globalThis.game = g;
  globalThis.foundry = { applications: { api: { HandlebarsApplicationMixin: base => base, ApplicationV2: class {} } } };
  g.settings.register = (_, key, opts) => {
    assert.equal(opts.scope, 'client');
    assert.equal(opts.config, false);
  };
  g.settings.registerMenu = (_, key, opts) => assert.equal(opts.restricted, false);
  g.keybindings = { register: (_, key, opts) => assert.equal(opts.restricted, false) };
  await import('../scripts/main.mjs');
  callbacks.init();
  callbacks.ready();
  const tools = {};
  g.user.isGM = false;
  callbacks.getSceneControlButtons({ tokens: { tools } });
  assert.equal(Object.keys(tools).length, 0);
  g.user.id = 'player1';
  g.world = { id: 'mago' };
  const playerTools = {};
  callbacks.getSceneControlButtons({ tokens: { tools: playerTools } });
  assert.equal(playerTools['khuzoe-chronicle'].button, true);
  g.user.isGM = true;
  callbacks.getSceneControlButtons({ tokens: { tools } });
  assert.equal(tools['khuzoe-chronicle'].button, true);
});

test('il giocatore esporta solo nomi osservabili e il proprio inventario identificato', () => {
  const g = fake();
  g.user = { id: 'player1', isGM: false };
  const read = { testUserPermission: (user, level) => user === g.user && level === 'OBSERVER' };
  const own = { testUserPermission: user => user === g.user };
  Object.assign(g.scenes.active, { name: 'Nome GM', navName: 'Il porto', tokens: [
    { hidden: true, get actor() { throw Error('Hidden'); } },
    { object: { isVisible: false }, get actor() { throw Error('Fog'); } },
    { object: { isVisible: true }, actor: { id: 'npc', name: 'Custode', type: 'npc', ...read } }
  ] });
  Object.assign(g.actors[0], own);
  Object.assign(g.actors[0].items[1], own);
  g.actors.push({ id: 'n', name: 'Altro PG', type: 'character', ...read,
    get items() { throw Error('Inventario altrui'); } });
  g.actors.push({ id: 's', name: 'Segreto', type: 'npc', visible: false, ...own });
  g.items.push({ id: 's', name: 'Pozione', ...read, system: { identified: false } });
  g.items.push({ id: 'n', name: 'Spada', ...read, system: { identification: { status: 'unidentified' } } });
  g.items.push({ id: 't', name: 'Lira', ...read });
  assert.deepEqual(narrativeNames(g).map(e => e.name), ['Il porto', 'Custode', 'Eroe', 'Altro PG', 'Lira', 'Anello']);
  g.modules.get('khuzoe-calendar').api.getClock = () => { throw Error('Calendar unavailable'); };
  assert.equal(gameDate(g), '');
});

test('il microfono accetta solo la risposta della sua finestra locale e non espone credenziali', async () => {
  const g = fake(), sent = [];
  g.user = { id: 'player1', name: 'Giocatore', isGM: false };
  g.world = { id: 'mondo-1' };
  g.settings.get = () => assert.fail('Lettura delle chiavi del DM');
  const popup = { postMessage: (...args) => sent.push(args) };
  let url, receive;
  const browser = {
    location: { origin: 'http://203.0.113.12:30000' }, crypto, MessageChannel, setTimeout, clearTimeout,
    open: href => { url = new URL(href); return popup; },
    addEventListener: (_, cb) => { receive = cb; }, removeEventListener() {}
  };
  openPlayer(g, browser);
  assert.equal(url.origin + url.pathname, 'http://127.0.0.1:47842/giocatore');
  const fragment = new URLSearchParams(url.hash.slice(1));
  assert.deepEqual([...fragment.keys()], ['nonce', 'source']);
  const data = { type: 'khz-ready', nonce: fragment.get('nonce') };
  receive({ data, origin: browser.location.origin, source: popup });
  receive({ data, origin: url.origin, source: {} });
  receive({ data: { ...data, nonce: 'wrong' }, origin: url.origin, source: popup });
  assert.equal(sent.length, 0);
  receive({ data, origin: url.origin, source: popup });
  const [[payload, origin, [port]]] = sent;
  assert.equal(origin, url.origin);
  assert.equal(payload.identity.userId, 'player1');
  assert.equal(payload.identity.campaignId, 'oltre-il-velo');
  assert.ok(!JSON.stringify(payload).includes('test-code'));
  g.user.id = 'other';
  const response = new Promise(resolve => { port.onmessage = event => resolve(event.data); });
  port.postMessage({ type: 'context', id: 1 });
  assert.deepEqual(await response, { type: 'context', id: 1, changed: true });
  port.postMessage({ type: 'close' });
  port.close();
});
