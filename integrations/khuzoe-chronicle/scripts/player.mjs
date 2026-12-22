import { gameDate, narrativeNames, wikiCampaign } from './bridge.mjs';

const local = 'http://127.0.0.1:47842';

export function isPlayer(game) {
  return game.user?.isGM === false && !!game.user.id && !!game.world?.id;
}

// The Foundry host can open the local UI and supply names, never issue a command.
// No local credential or recorder state is sent over this channel.
export function openPlayer(game, browser = window) {
  if (!isPlayer(game)) return;
  const source = browser.location.origin;
  const nonce = Array.from(browser.crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  const identity = {
    worldId: game.world.id, userId: game.user.id, campaignId: wikiCampaign(game),
    world: String(game.world.title || game.world.id), user: String(game.user.name || game.user.id)
  };
  const popup = browser.open(local + '/giocatore#' + new URLSearchParams({ nonce, source }),
    '_blank', 'popup,width=465,height=630,resizable=yes,scrollbars=yes');
  if (!popup) {
    globalThis.ui?.notifications?.warn('Consenti le finestre popup per questo mondo e riapri il microfono.');
    return;
  }
  const cleanup = () => {
    browser.removeEventListener('message', ready);
    browser.clearTimeout(timer);
  };
  const ready = event => {
    if (event.source !== popup || event.origin !== local ||
        event.data?.type !== 'khz-ready' || event.data.nonce !== nonce) return;
    cleanup();
    const { port1, port2 } = new browser.MessageChannel();
    port1.onmessage = ({ data }) => {
      if (data?.type === 'close') return port1.close();
      if (data?.type !== 'context' || !Number.isSafeInteger(data.id)) return;
      const result = { type: 'context', id: data.id };
      if (!isPlayer(game) || identity.worldId !== game.world.id || identity.userId !== game.user.id ||
          identity.campaignId !== wikiCampaign(game)) {
        result.changed = true;
      } else {
        result.gameDate = gameDate(game);
        try { result.entities = narrativeNames(game); } catch { result.unavailable = true; }
      }
      port1.postMessage(result);
    };
    popup.postMessage({ type: 'khz-hello', nonce, identity }, local, [port2]);
  };
  const timer = browser.setTimeout(cleanup, 20000);
  browser.addEventListener('message', ready);
}
