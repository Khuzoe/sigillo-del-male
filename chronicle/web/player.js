'use strict';
const $ = selector => document.querySelector(selector);
const buttons = [...document.querySelectorAll('button[data-action]')];
const labels = {
  ready: 'Pronto', offline: 'In attesa', connecting: 'Connessione a Discord', joining: 'Accesso al vocale',
  recording: 'Registrazione in corso', paused: 'In pausa', processing: 'Elaborazione',
  blocked: 'Registratore occupato', error: 'Controlla Discord'
};
const params = new URLSearchParams(location.hash.slice(1));
const source = params.get('source'), nonce = params.get('nonce');
history.replaceState(null, '', '/giocatore');
window.lucide?.createIcons();
let port, identity, statusData, busy = false, sequence = 0;
const message = text => {
  $('#message').textContent = text || '';
  $('#message').hidden = !text;
};
function updateButtons() {
  const state = statusData?.state;
  const enabled = {
    status: true, context: statusData?.paired && state !== 'blocked',
    start: ['offline', 'ready', 'error'].includes(state),
    pause: state === 'recording', resume: state === 'paused', stop: ['recording', 'paused'].includes(state)
  };
  for (const b of buttons) b.disabled = busy || !enabled[b.dataset.action];
  $('#pair button').disabled = busy;
}
function show(data) {
  statusData = data;
  $('#pairing').hidden = data.paired;
  $('#hint').hidden = $('#controls').hidden = !data.paired;
  $('#title').textContent = data.paired ? data.name : 'Primo collegamento';
  if (!data.paired) return;
  $('#operator').textContent = 'Discord · ' + data.operator;
  $('#state').textContent = data.switchOnStart ? 'Pronto · cambio automatico' : labels[data.state] || 'Collegato';
  $('#state').dataset.state = data.state;
  const sec = Math.max(0, Math.floor(Number(data.elapsed) || 0));
  $('#clock').textContent = [Math.floor(sec / 3600), Math.floor(sec / 60) % 60, sec % 60]
    .map(n => String(n).padStart(2, '0')).join(':');
}
// Only request optional narrative fields. Ignore unsolicited messages and never
// forward an arbitrary object from the remote Foundry page to a local endpoint.
function context() {
  return new Promise(resolve => {
    const id = ++sequence;
    const done = data => {
      clearTimeout(timeout);
      port.removeEventListener('message', receive);
      resolve(data);
    };
    const receive = ({ data }) => {
      if (data?.type !== 'context' || data.id !== id) return;
      if (data.changed) return done(null);
      const fields = {};
      if (typeof data.gameDate === 'string') fields.gameDate = data.gameDate.slice(0, 20);
      if (Array.isArray(data.entities)) fields.entities = data.entities.slice(0, 1000)
        .filter(e => ['npc','player','location','item'].includes(e?.type) && typeof e.name === 'string' && typeof e.id === 'string')
        .map(e => ({ id: e.id.slice(0, 96), name: e.name.slice(0, 160), type: e.type }));
      done(fields);
    };
    const timeout = setTimeout(() => done(null), 2200);
    port.addEventListener('message', receive);
    port.postMessage({ type: 'context', id });
  });
}
async function send(body) {
  const response = await fetch('/player/control', {
    method: 'POST', credentials: 'same-origin', redirect: 'error',
    headers: { 'Content-Type': 'application/json', 'X-Chronicle': 'player' },
    body: JSON.stringify({ ...identity, ...body }),
    signal: AbortSignal.timeout(body.action === 'status' ? 6000 : 60000)
  }).catch(() => { throw Error('Verifica che Chronicle sia aperto su questo PC, poi premi Aggiorna.'); });
  const data = await response.json();
  if (!response.ok || !data.ok) throw Error(data.error || 'Operazione non riuscita.');
  return data;
}
async function act(action, silent = false) {
  if (!identity || busy) return;
  if (action === 'start' && !confirm('Avviare la registrazione di ' + statusData.name +
      '? Conferma che tutti hanno accettato la registrazione e l’elaborazione per la cronaca.')) return;
  busy = true;
  updateButtons();
  if (!silent) message(action === 'start' ? 'Collegamento al vocale…' : action === 'stop' ? 'Chiusura della registrazione…' : '');
  try {
    const body = { action };
    if (action === 'pair') body.code = $('#code').value.trim();
    if (action === 'start') body.consent = true;
    if (['start','stop','context','resume'].includes(action)) {
      const fields = await context();
      if (!fields && action !== 'stop') throw Error('Riapri il microfono dal tuo mondo Foundry per aggiornare il collegamento.');
      if (action !== 'resume' && fields) Object.assign(body, fields);
      if (action === 'context' && !body.entities && !body.gameDate) throw Error('Contesto non disponibile in questo mondo.');
    }
    const previousError = statusData?.error;
    const data = await send(body);
    show(data);
    if (action === 'pair') $('#code').value = '';
    if (!silent || data.error || previousError) message(data.error || (action === 'context' ? 'Contesto inviato al PC.' : ''));
  } catch (error) {
    message(error.message);
    if (action !== 'status' && action !== 'pair') {
      try { show(await send({ action: 'status' })); } catch { /* The next refresh can retry. */ }
    } else if (!statusData) {
      $('#title').textContent = 'Collegamento non riuscito';
    }
  } finally {
    busy = false;
    updateButtons();
  }
}
$('#pair').addEventListener('submit', event => { event.preventDefault(); void act('pair'); });
for (const b of buttons) b.addEventListener('click', () => void act(b.dataset.action));

function connect() {
  const opener = window.opener;
  if (!opener || !/^https?:\/\/[^/]+$/.test(source || '') || !/^[0-9a-f]{32}$/.test(nonce || '')) return;
  function hello(event) {
    if (event.source !== opener || event.origin !== source || event.data?.type !== 'khz-hello' ||
        event.data.nonce !== nonce || !event.ports[0]) return;
    const info = event.data.identity;
    if (!info || typeof info.worldId !== 'string' || typeof info.userId !== 'string') return;
    window.removeEventListener('message', hello);
    window.opener = null;
    identity = { worldId: info.worldId, userId: info.userId, campaignId: typeof info.campaignId === 'string' ? info.campaignId : '' };
    $('#identity').textContent = [info.world, info.user].map(s => String(s || '').slice(0, 80)).join(' · ');
    port = event.ports[0];
    port.start();
    window.addEventListener('pagehide', () => { port.postMessage({ type: 'close' }); port.close(); }, { once: true });
    void act('status');
    setInterval(() => {
      if (!document.hidden && statusData?.paired) void act('status', true);
    }, 2500);
  }
  window.addEventListener('message', hello);
  opener.postMessage({ type: 'khz-ready', nonce }, source);
}
setTimeout(() => {
  if (identity) return;
  $('#title').textContent = 'Apri il microfono in Foundry';
  $('#identity').textContent = 'Entra nel mondo come giocatore e premi il microfono nella barra dei token. Usa il browser in cui hai abbinato Chronicle.';
}, 4200);
connect();
