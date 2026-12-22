import { campaign, gameDate, moduleId, request } from './bridge.mjs';
import { isPlayer, openPlayer } from './player.mjs';

const Base = foundry.applications.api.HandlebarsApplicationMixin(foundry.applications.api.ApplicationV2);
const labels = {
  ready: 'Pronto', recording: 'Registrazione in corso', paused: 'In pausa',
  processing: 'Elaborazione in corso', offline: 'Discord disconnesso', error: 'Controlla il PC',
  connecting: 'Connessione a Discord', joining: 'Accesso al canale vocale'
};
let remote;

class ChronicleWindow extends Base {
  static DEFAULT_OPTIONS = {
    id: 'khuzoe-chronicle-panel', classes: ['khz-chronicle-remote'],
    window: { title: 'Khuzoe Chronicle', icon: 'fa-solid fa-microphone-lines' },
    position: { width: 430, height: 'auto' }
  };
  static PARTS = { remote: { template: 'modules/khuzoe-chronicle/templates/remote.hbs' } };
  async _prepareContext(options) {
    if (!game.user?.isGM) return { ...await super._prepareContext(options), player: true };
    const paired = Boolean(game.settings.get(moduleId, 'secret'));
    return {
      ...await super._prepareContext(options), campaign: campaign(game), manual: game.settings.get(moduleId, 'campaign'),
      date: gameDate(game), origin: location.origin, paired
    };
  }
  async _onRender(context, options) {
    await super._onRender(context, options);
    if (!game.user?.isGM) {
      this.element.querySelector('[data-open-player]')?.addEventListener('click', () => openPlayer(game));
      return;
    }
    const root = this.element.querySelector('[data-chronicle]');
    root.addEventListener('click', event => {
      const action = event.target.closest('[data-chronicle-command]')?.dataset.chronicleCommand;
      if (action) void this.act(action, root);
    });
    if (context.paired) void this.act('status', root);
  }
  async act(action, root) {
    if (!game.user?.isGM || this.busy) return;
    const status = root.querySelector('[data-state]');
    const message = root.querySelector('[data-message]');
    const buttons = root.querySelectorAll('[data-chronicle-command]');
    const enabled = new Set(['pair', 'forget', 'status', 'context']);
    this.busy = true;
    buttons.forEach(button => { button.disabled = true; });
    message.textContent = '';
    let rerender = false;
    try {
      if (action === 'pair' || action === 'forget') {
        const key = root.querySelector('[name="chronicle-code"]');
        const fallback = root.querySelector('[name="chronicle-campaign"]').value.trim();
        if (action === 'pair') {
          if (fallback && !/^[a-z0-9][a-z0-9_-]{0,95}$/.test(fallback)) throw new Error('ID campagna non valido.');
          const secret = key.value.trim() || game.settings.get(moduleId, 'secret');
          if (!secret) throw new Error('Inserisci il codice di abbinamento di Chronicle.');
          await game.settings.set(moduleId, 'campaign', fallback);
          await game.settings.set(moduleId, 'secret', secret);
        } else {
          await game.settings.set(moduleId, 'secret', '');
        }
        key.value = '';
        rerender = true;
        return;
      }
      if (action === 'start' && !await foundry.applications.api.DialogV2.confirm({
        window: { title: 'Avvia la registrazione Discord' },
        content: '<p>Tutti i partecipanti hanno accettato la registrazione e l’elaborazione del testo per la cronaca?</p>'
      })) action = 'status';
      status.textContent = 'Collegamento…';
      const data = await request(game, action);
      const elapsed = Math.max(0, Math.floor(Number(data.elapsed) || 0));
      status.textContent = data.switchOnStart ? 'Pronto · cambio campagna all’avvio' : labels[data.state] || 'Chronicle collegato';
      if (data.state === 'recording' || data.state === 'paused') {
        enabled.add('stop');
        enabled.add(data.state === 'recording' ? 'pause' : 'resume');
        status.textContent += ' · ' + Math.floor(elapsed / 60) + ' min ' + elapsed % 60 + ' s';
      } else if (['offline', 'ready', 'error'].includes(data.state)) enabled.add('start');
      root.querySelector('[data-date]').textContent = gameDate(game) || 'Data non disponibile';
      if (action === 'context') message.textContent = 'Nomi e data inviati al PC.';
      if (data.error) message.textContent = data.error;
    } catch (error) {
      status.textContent = 'Verifica il collegamento';
      message.textContent = error.message;
    } finally {
      this.busy = false;
      buttons.forEach(button => { button.disabled = !enabled.has(button.dataset.chronicleCommand); });
      if (rerender && this.rendered) this.render();
    }
  }
}

function open() {
  if (!game.user?.isGM) return openPlayer(game);
  remote ??= new ChronicleWindow();
  remote.render({ force: true });
  return remote;
}

Hooks.once('init', () => {
  game.settings.register(moduleId, 'secret', { scope: 'client', config: false, type: String, default: '' });
  game.settings.register(moduleId, 'campaign', { scope: 'client', config: false, type: String, default: '' });
  game.settings.registerMenu(moduleId, 'remote', {
    name: 'Khuzoe Chronicle', label: 'Apri registratore', icon: 'fa-solid fa-microphone-lines',
    type: ChronicleWindow, restricted: false
  });
  game.keybindings.register(moduleId, 'remote', {
    name: 'Apri Khuzoe Chronicle', restricted: false, editable: [], onDown: () => { open(); return true; }
  });
});
Hooks.on('getSceneControlButtons', controls => {
  if (!game.user?.isGM && !isPlayer(game)) return;
  const group = Array.isArray(controls) ? controls.find(c => c.name === 'token') : controls.tokens || controls.token;
  if (!group?.tools) return;
  const tool = { name: moduleId, title: 'Khuzoe Chronicle', button: true, icon: 'fa-solid fa-microphone-lines', visible: true, onChange: open };
  if (Array.isArray(group.tools)) group.tools.push({ ...tool, onClick: open });
  else group.tools[moduleId] = { ...tool, order: Object.keys(group.tools).length };
});
Hooks.once('ready', () => { game.modules.get(moduleId).api = Object.freeze({ open }); });
