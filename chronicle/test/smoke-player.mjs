// End to end on a temporary browser profile. Remote Foundry hosts, users and
// Discord are fixtures. The module, popup, HTTP server and local storage are real.
import { serve } from '../server.mjs';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)(process.env.CHRONICLE_PLAYWRIGHT || 'playwright');
const directory = mkdtempSync(join(tmpdir(), 'khuzoe-player-'));
const app = await serve({ directory, port: 0 });
const { origin } = new URL(app.url);
const out = resolve('output/chronicle-qa');
mkdirSync(out, { recursive: true });
const first = 'http://203.0.113.8:30000', next = 'http://198.51.100.14:31000', last = 'https://test.invalid';
const operator = '10000000000000001';
let browser;
try {
  const { engine } = app;
  for (const id of ['mago-folle', 'oltre-il-velo']) {
    engine.config.profiles[id] = { operators: [operator], members: [{ discordId: operator, name: 'Andre' }] };
    engine.vault.transient.set('bot-' + id, 'fixture');
  }
  engine.config.selected = 'cripta-di-sangue';
  let campaignId = engine.config.selected, state = 'ready';
  const actions = [];
  engine.connect = async id => { campaignId = id; state = 'ready'; };
  Object.assign(engine.recorder, {
    status: () => ({ state, campaignId, connected: !!campaignId, present: [operator], elapsed: 0, tracks: [],
      id: ['paused', 'recording'].includes(state) ? 'test' : '' }),
    disconnect: async () => { campaignId = ''; state = 'offline'; },
    ...Object.fromEntries(Object.entries({ start: 'recording', pause: 'paused', resume: 'recording', stop: 'ready' })
      .map(([name, nextState]) => [name, async () => { actions.push(name + '/' + campaignId); state = nextState; }]))
  });
  browser = await chromium.launch({ executablePath: process.env.CHRONICLE_CHROME, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 900 }, locale: 'it-IT' });
  ctx.setDefaultTimeout(9000);
  const errors = [];
  ctx.on('page', p => {
    p.on('pageerror', err => { errors.push(err.message); console.error(err.message); });
    p.on('dialog', d => d.accept());
  });
  await ctx.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    if (![first, next, last].includes(url.origin)) return route.abort();
    if (/^\/(bridge|main|player)\.mjs$/.test(url.pathname)) {
      const body = readFileSync(new URL('../../integrations/khuzoe-chronicle/scripts' + url.pathname, import.meta.url), 'utf8');
      return route.fulfill({ contentType: 'text/javascript', body: body.replaceAll('http://127.0.0.1:47842', origin) });
    }
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset="utf-8">
      <button disabled id="mic">Microfono</button>
      <script type="module">
        const cb={};
        window.Hooks={on:(k,f)=>cb[k]=f,once:(k,f)=>cb[k]=f};
        window.foundry={applications:{api:{HandlebarsApplicationMixin:b=>b,ApplicationV2:class{}}}};
        window.game={settings:{register(){},registerMenu(){},get(){throw Error('GM settings accessed')}},
          keybindings:{register(){}},modules:new Map([['khuzoe-chronicle',{}]]),
          world:{id:location.pathname.slice(1),title:'Mondo di prova'},
          user:{id:'user-1',name:'Andre',isGM:false},
          actors:[{id:'a',name:'Una voce',type:'npc',testUserPermission:()=>true},
            {id:'b',name:'Nascosto',type:'npc',testUserPermission:()=>false}]};
        await import('/main.mjs');
        cb.init(); cb.ready();
        const tools={};cb.getSceneControlButtons({tokens:{tools}});
        const mic=document.getElementById('mic');
        mic.onclick=tools['khuzoe-chronicle'].onChange;mic.disabled=false;
      </script>` });
  });
  const pc = await ctx.newPage(), game = await ctx.newPage();
  await pc.goto(app.url);
  await pc.locator('[data-a="go"][data-v="settings"]').click();
  async function open(host, world) {
    await game.goto(host + '/' + world);
    const [popup] = await Promise.all([game.waitForEvent('popup'), game.locator('#mic').click()]);
    await popup.setViewportSize({ width: 465, height: 630 });
    await popup.locator('#controls:visible,#pairing:visible').first().waitFor().catch(async err => {
      console.error(await popup.locator('body').innerText()); throw err;
    });
    return popup;
  }
  async function pair(popup, id, label) {
    assert.ok(await popup.locator('#pairing').isVisible());
    await pc.locator('#playerOperator').selectOption({ label: label + ' · Andre' });
    if (id === 'mago-folle') await pc.locator('#playerPanel').screenshot({ path: join(out, 'giocatore-impostazioni.png') });
    await pc.locator('[data-a="playerCode"]').click();
    const code = await pc.locator('#oneTime').inputValue();
    assert.ok(code.length >= 16);
    await popup.locator('#code').fill(code);
    await popup.locator('#pair button').click();
    await popup.locator('#controls').waitFor();
    assert.equal(await popup.locator('#title').innerText(), label);
    assert.ok(engine.config.playerLinks[id]);
    assert.ok(!game.url().includes(code) && !popup.url().includes(code));
    assert.equal(await popup.evaluate(() => document.cookie), '');
    assert.equal(await popup.evaluate(() => !!window.opener), false);
    await pc.locator('[data-a="refreshPlayers"]').click();
    await pc.locator('[data-a="revokePlayer"][data-v="' + id + '"]').waitFor();
  }
  const step = async (popup, action, result) => {
    await popup.locator('[data-action="' + action + '"]').click();
    await popup.locator('#state[data-state="' + result + '"]').waitFor();
  };
  const one = await open(first, 'sottomonte');
  await one.screenshot({path:join(out, 'giocatore-abbinamento.png')});
  await pair(one, 'mago-folle', 'Mago Folle');
  await one.close();
  const two = await open(next, 'sottomonte');
  assert.equal(await two.locator('#title').innerText(), 'Mago Folle');
  assert.equal(actions.length, 0);
  await two.screenshot({path:join(out, 'giocatore.png')});
  await step(two, 'start', 'recording');
  assert.deepEqual(engine.db('mago-folle').get('foundry').map(e => e.name), ['Una voce']);
  await step(two, 'pause', 'paused');
  const otherGame = await open(last, 'velo');
  await pair(otherGame, 'oltre-il-velo', 'Oltre il Velo');
  assert.equal(await otherGame.locator('#state').getAttribute('data-state'), 'blocked');
  assert.ok(await otherGame.locator('[data-action="start"]').isDisabled());
  // The original Foundry page was closed. It must still be possible to stop.
  await step(two, 'stop', 'ready');
  await step(otherGame, 'status', 'offline');
  await step(otherGame, 'start', 'recording');
  await step(otherGame, 'pause', 'paused');
  await step(otherGame, 'resume', 'recording');
  await step(otherGame, 'stop', 'ready');
  await pc.locator('#nav [data-a="go"][data-v="home"]').click();
  await pc.locator('#view:not(.busy)').waitFor();
  assert.equal(await pc.locator('#campaign').inputValue(), 'oltre-il-velo');
  await otherGame.close();
  const third = await open(first, 'velo');
  assert.equal(await third.locator('#title').innerText(), 'Oltre il Velo');
  await pc.locator('[data-a="go"][data-v="settings"]').click();
  await pc.locator('[data-a="revokePlayer"][data-v="oltre-il-velo"]').click();
  await third.locator('#pairing').waitFor();
  const surviving = await open(last, 'sottomonte');
  assert.equal(await surviving.locator('#title').innerText(), 'Mago Folle');
  assert.deepEqual(actions, ['start/mago-folle','pause/mago-folle','stop/mago-folle',
    'start/oltre-il-velo','pause/oltre-il-velo','resume/oltre-il-velo','stop/oltre-il-velo']);
  assert.deepEqual(errors, []);
  console.log('OK · due campagne, tre origini, cambio IP e porta, apertura da giocatore, controllo locale e blocco tra campagne.');
} finally {
  await browser?.close();
  await app.close();
  rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
}
