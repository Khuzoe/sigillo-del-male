export const moduleId = 'khuzoe-chronicle';
const endpoint = 'http://127.0.0.1:47842/foundry';
const actions = new Set(['status', 'start', 'stop', 'pause', 'resume', 'context']);

export function wikiCampaign(game) {
  try {
    const wikiSync = game.modules.get('cripta-wiki-sync')?.api;
    return String(wikiSync?.calendar?.getContext?.()?.campaignId || '').trim();
  } catch { return ''; }
}

export function campaign(game) {
  return String(wikiCampaign(game) ||
    game.settings.get(moduleId, 'campaign') || '').trim();
}

export function gameDate(game) {
  try { return calendarDate(game); } catch { return ''; }
}

function calendarDate(game) {
  const calendar = game.modules.get('khuzoe-calendar')?.api;
  const date = calendar?.getClock?.()?.date;
  const months = calendar?.getDefinition?.()?.months;
  if (!date || !Array.isArray(months)) return '';
  const month = months.findIndex(row => row.id === date.monthId);
  if (month < 0 || !Number.isSafeInteger(date.year) || !Number.isInteger(date.day) ||
      date.day < 1 || date.day > months[month].days) return '';
  return [date.year, month + 1, date.day].join('-');
}

function collection(value) {
  return value?.contents || value || [];
}

// Explicit field allowlist. Do not serialize Foundry documents, runtime values,
// combat, roll results, user settings or the contents of journals.
export function narrativeNames(game) {
  const entries = new Map();
  const gm = game.user?.isGM === true;
  const readable = (doc, level = 'OBSERVER') => {
    if (gm) return true;
    try {
      return !!game.user?.id && !doc?.hidden && doc?.visible !== false &&
        doc?.testUserPermission?.(game.user, level) === true;
    } catch { return false; }
  };
  const knownItem = item => gm || (readable(item) && item.system?.identified !== false &&
    item.system?.identification?.status !== 'unidentified');
  function add(record, type, id = record?.id) {
    const name = String(record?.name || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 160);
    if (!name || !id || entries.size >= 1000) return;
    const key = type + '/' + id;
    if (!entries.has(key)) entries.set(key, { id: String(id).slice(0, 96), name, type });
  }
  const active = game.scenes?.active;
  if (gm) add(active, 'location');
  else if (active && !active.hidden && active.visible !== false && (active.navName || readable(active))) {
    add({ id: active.id, name: active.navName || active.name }, 'location');
  }
  for (const token of collection(active?.tokens)) {
    if (token.hidden || (!gm && token.object?.isVisible !== true)) continue;
    const actor = token.actor;
    if (actor && readable(actor)) add(actor, actor.type === 'character' ? 'player' : 'npc');
  }
  for (const actor of collection(game.actors)) {
    if (!readable(actor) || !['character', 'npc'].includes(actor.type)) continue;
    add(actor, actor.type === 'character' ? 'player' : 'npc');
  }
  for (const item of collection(game.items)) if (knownItem(item)) add(item, 'item');
  for (const actor of collection(game.actors)) {
    if (!readable(actor, 'OWNER') || actor.type !== 'character') continue;
    for (const item of collection(actor.items)) {
      if (knownItem(item) && ['weapon', 'equipment', 'consumable', 'tool', 'loot', 'container'].includes(item.type)) {
        add(item, 'item', actor.id + '-' + item.id);
      }
    }
  }
  return [...entries.values()];
}

export async function request(game, action, send = fetch) {
  if (!game.user?.isGM || !actions.has(action)) throw new Error('Comando non disponibile.');
  const secret = String(game.settings.get(moduleId, 'secret') || '').trim();
  const campaignId = campaign(game);
  if (!secret) throw new Error('Inserisci il codice di abbinamento di Chronicle.');
  if (!/^[a-z0-9][a-z0-9_-]{0,95}$/.test(campaignId)) throw new Error('Configura l’ID della campagna.');
  const body = { action, campaignId };
  if (['context', 'start', 'stop'].includes(action)) {
    try {
      body.gameDate = gameDate(game);
      body.entities = narrativeNames(game);
    } catch (error) {
      if (action !== 'stop') throw new Error('Impossibile leggere il contesto narrativo.');
      // Stopping a recording must also work if an optional module is unavailable.
      delete body.gameDate;
      delete body.entities;
    }
  }
  let res;
  try {
    res = await send(endpoint, {
      method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + secret },
      body: JSON.stringify(body), signal: AbortSignal.timeout(action === 'status' ? 6000 : 50000)
    });
  } catch {
    throw new Error('Verifica che Chronicle sia avviato su questo PC, che l’origine Foundry sia consentita e che il browser abbia accesso alla rete locale.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) throw new Error(String(data?.error || 'Verifica codice e campagna nell’app Windows.').slice(0, 300));
  if (campaign(game) !== campaignId || !game.user?.isGM) throw new Error('Campagna o account modificati durante il collegamento.');
  return data;
}
