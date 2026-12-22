import {createHash, randomBytes} from 'node:crypto';
import {profile} from './config.mjs';

// Local dashboard issues single-use codes. Foundry never holds a code, a bot
// token or a browser credential. World and user IDs only select a binding.
const tickets = new WeakMap();
const digest = value => createHash('sha256').update(value).digest('hex');
const lifetime = 10 * 60 * 1000;
const allowed = (p, id) => p.operators.includes(id) && p.members.some(m => m.discordId === id);
const assert = (ok, message) => { if (!ok) throw Error(message); };

export function playerOptions(config) {
  return config.campaigns.map(({id, name}) => {
    const p = profile(config, id);
    const link = config.playerLinks[id];
    return {id, name, operators: p.members.filter(m => allowed(p, m.discordId))
      .map(m => ({id: m.discordId, name: m.name})),
      link: link ? {worldId: link.worldId, userId: link.userId, operatorId: link.operatorId} : null};
  });
}

export function issuePlayerCode(engine, id, operatorId, now = Date.now()) {
  const p = profile(engine.config, id);
  assert(allowed(p, operatorId), 'Scegli un operatore presente tra i partecipanti autorizzati.');
  assert(engine.vault.has('bot-' + id), 'Configura prima il bot Discord per questa campagna.');
  assert(!engine.config.playerLinks[id], 'Revoca il collegamento precedente prima di sostituirlo.');
  const code = randomBytes(12).toString('base64url');
  if (!tickets.has(engine)) tickets.set(engine, new Map());
  tickets.get(engine).set(id, {digest: digest(code), operatorId, expires: now + lifetime});
  return {code, expires: now + lifetime};
}

export function revokePlayer(engine, id) {
  tickets.get(engine)?.delete(id);
  delete engine.config.playerLinks[id];
  engine.saveConfig();
  return {ok: true};
}

function identity(body) {
  const {worldId, userId} = body;
  assert([worldId, userId].every(v => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(v)),
    'Apri il microfono dal tuo mondo Foundry dopo aver effettuato l’accesso.');
  return {worldId, userId, cookie: 'khz-player-' + digest(worldId + '/' + userId).slice(0, 32)};
}

function setCookie(res, name, value) {
  res.setHeader('Set-Cookie', name + '=' + value +
    '; Path=/player/control; Max-Age=34560000; HttpOnly; SameSite=Strict');
}

export function playerAccess(engine, body, req, res, now = Date.now()) {
  const {worldId, userId, cookie} = identity(body);
  const {config} = engine;
  const paired = config.campaigns.find(c => {
    const grant = config.playerLinks[c.id];
    return grant?.worldId === worldId && grant.userId === userId;
  });
  const matches = id => !body.campaignId || body.campaignId === id;
  if (body.action === 'pair') {
    const code = String(body.code || '').trim();
    const pending = tickets.get(engine);
    const ticket = [...(pending || [])].find(([, v]) => v.digest === digest(code) && v.expires > now);
    assert(ticket, 'Codice non valido, scaduto o già usato. Creane uno nuovo su questo PC.');
    const [id, {operatorId}] = ticket;
    assert(matches(id), 'Il mondo indica una campagna diversa. Verifica la scelta in Chronicle e in Wiki Sync.');
    assert(!paired && !config.playerLinks[id], 'Abbinamento già presente. Per sostituirlo, revocalo in Chronicle.');
    assert(allowed(profile(config, id), operatorId), 'Operatore non più autorizzato.');
    const token = randomBytes(32).toString('hex');
    config.playerLinks[id] = {worldId, userId, operatorId, digest: digest(token)};
    try { engine.saveConfig(); } catch (error) { delete config.playerLinks[id]; throw error; }
    pending.delete(id);
    setCookie(res, cookie, token);
    return {id, operatorId};
  }
  const token = (req.headers.cookie || '').split(';').map(s => s.trim())
    .find(s => s.startsWith(cookie + '='))?.slice(cookie.length + 1);
  const grant = paired && config.playerLinks[paired.id];
  if (!grant || !token || digest(token) !== grant.digest) {
    if (body.action === 'status') return null;
    throw Error('Abbina il browser a Chronicle prima di usare il registratore.');
  }
  assert(matches(paired.id), 'La campagna di Wiki Sync è diversa da quella abbinata.');
  assert(allowed(profile(config, paired.id), grant.operatorId), 'Operatore non più autorizzato.');
  if (body.action === 'status') setCookie(res, cookie, token);
  return {id: paired.id, operatorId: grant.operatorId};
}
