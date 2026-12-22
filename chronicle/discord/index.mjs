import { isAbsolute } from 'node:path';
import { Capture, markDelivered, pending, repair } from './tracks.mjs';
import { connectDiscord } from './transport.mjs';

const isId = id => typeof id === 'string' && /^\d{16,20}$/.test(id);
function validate({ campaignId, guildId, voiceId, textId, operators, members, notify = false }) {
  if (!/^[a-z0-9][a-z0-9_-]{0,95}$/.test(campaignId || '')) throw new Error('Scegli una campagna valida.');
  if (![guildId, voiceId, textId].every(isId)) throw new Error('Verifica gli ID del server e dei canali Discord.');
  if (!Array.isArray(operators) || !operators.length || !operators.every(isId)) {
    throw new Error('Inserisci gli ID Discord degli operatori autorizzati.');
  }
  if (!Array.isArray(members) || !members.length || members.some(m => !isId(m?.discordId)) ||
      new Set(members.map(m => m.discordId)).size !== members.length) {
    throw new Error('Verifica gli ID dei partecipanti consenzienti. Usa un ID univoco a persona.');
  }
  return {
    campaignId, guildId, voiceId, textId, operators: [...operators], notify: notify === true,
    members: members.map(({ discordId, name, character }) => ({
      discordId, name: String(name || character || discordId).trim().slice(0, 100),
      character: String(character || '').trim().slice(0, 100)
    }))
  };
}

/**
 * No credentials are loaded from disk. The host supplies a bot token at
 * connection time and receives only local audio paths, notes and identity data.
 */
export function createRecorder({ directory, onFinish, onStatus, transport = connectDiscord, clock }) {
  if (!isAbsolute(directory) || typeof onFinish !== 'function') throw new Error('Configura archivio e consegna delle registrazioni.');
  let state = 'offline', active, link, config, timer, error = '', warning = '';
  let busy = false, fault = '', lastRefresh = 0;
  const status = () => ({
    state, connected: !!link?.ready(), campaignId: config?.campaignId || '', id: active?.meta.id || '',
    elapsed: active?.seconds || 0, tracks: active?.meta.tracks.map(track => ({ ...track })) || [],
    notes: active?.meta.notes.length || 0, present: link?.present() || [], error, warning
  });
  function report() {
    try { Promise.resolve(onStatus?.(status())).catch(() => {}); }
    catch { /* The host interface must not disrupt audio capture. */ }
    return status();
  }
  function warn(text) {
    warning = text;
    active?.warn(text);
    report();
  }
  function refresh() {
    lastRefresh = Date.now();
    link?.refresh().catch(() => warn('Pannello Discord non aggiornato.'));
    return report();
  }
  async function run(action) {
    if (busy) throw new Error('Operazione Discord in corso.');
    busy = true;
    try {
      return await action();
    } finally {
      busy = false;
      if (fault && active) await interrupt();
    }
  }
  function exchange(text) {
    if (!active && state !== 'joining') return;
    fault = text;
    if (!busy) void interrupt();
  }
  function detach() {
    clearInterval(timer);
    const capture = active;
    active = undefined;
    return capture;
  }
  function interrupt() {
    return run(async () => {
      const capture = detach();
      error = fault;
      state = 'error';
      fault = '';
      try { capture.finish(); } catch { /* Retain every existing file for repair. */ }
      await link.leave().catch(() => {});
      refresh();
    });
  }
  const sink = {
    recording: () => !!active && state === 'recording' && !fault,
    audio(member, pcm) {
      if (!sink.recording()) return;
      try { active.append(member, pcm); }
      catch { exchange('Scrittura audio interrotta. Verifica spazio e cartella sul PC.'); }
    },
    interrupted: () => exchange('Canale vocale disconnesso. Verifica le tracce prima del recupero.'),
    warn
  };
  function tick() {
    if (!active) return;
    if (!active.paused) {
      try { active.checkpoint(); }
      catch { exchange('Salvataggio audio interrotto. Verifica spazio e cartella sul PC.'); return; }
    }
    if (Date.now() - lastRefresh > 30000) refresh();
    else report();
  }
  function expected(condition, message = 'Azione non disponibile nello stato attuale.') {
    if (!condition) throw new Error(message);
  }
  async function deliver(recording) {
    state = 'processing';
    error = '';
    refresh();
    try {
      expected(recording.tracks.length, 'Nessuna voce registrata. Verifica gli utenti autorizzati e i permessi Discord.');
      await onFinish(recording);
      markDelivered(directory, recording.id);
      state = link ? 'ready' : 'offline';
      return refresh();
    } catch {
      state = 'error';
      error = recording.tracks.length ? 'Consegna interrotta. Recupera la registrazione dal PC.' :
        'Nessuna voce registrata. Verifica partecipanti, canale e permessi.';
      refresh();
      throw new Error(error);
    }
  }
  const controls = {
    status,
    connect: input => run(async () => {
      expected(!link, 'Disconnetti il bot prima di cambiare campagna.');
      const clean = validate(input);
      const token = String(input.token || '').trim();
      expected(token, 'Inserisci il token del bot.');
      error = warning = '';
      state = 'connecting';
      report();
      try {
        link = await transport(clean, token, controls, sink);
        config = clean;
        state = 'ready';
        return report();
      } catch {
        state = 'error';
        error = 'Connessione Discord non riuscita. Verifica token del bot, server, canali e permessi.';
        report();
        throw new Error(error);
      }
    }),
    disconnect: () => run(async () => {
      expected(!active, 'Termina la registrazione prima di disconnettere il bot.');
      await link?.destroy();
      config = link = undefined;
      state = 'offline';
      error = warning = '';
      return report();
    }),
    start: () => run(async () => {
      expected(link?.ready(), 'Collega prima il bot Discord.');
      expected(!active, 'Una registrazione è già in corso.');
      state = 'joining';
      error = warning = fault = '';
      report();
      try {
        await link.join();
        expected(!fault);
        active = new Capture(directory, config.campaignId, { clock });
        state = 'recording';
        timer = setInterval(tick, 2000);
        timer.unref();
        return refresh();
      } catch {
        await link.leave().catch(() => {});
        state = 'error';
        error = 'Avvio fallito. Verifica i partecipanti nel vocale, la cartella locale e i permessi per connettersi e scrivere in entrambi i canali.';
        refresh();
        throw new Error(error);
      }
    }),
    pause: () => run(async () => {
      expected(state === 'recording');
      try { active.pause(); }
      catch { exchange('Scrittura audio interrotta durante la pausa.'); throw new Error(fault); }
      state = 'paused';
      await link.changePause(true).catch(() => warn('Pausa attiva. Avviso vocale non aggiornato.'));
      return refresh();
    }),
    resume: () => run(async () => {
      expected(state === 'paused');
      await link.changePause(false);
      active.resume();
      state = 'recording';
      return refresh();
    }),
    note: text => run(async () => {
      expected(active);
      active.note(text);
      return report();
    }),
    stop: () => run(async () => {
      expected(active, 'Nessuna registrazione in corso.');
      const capture = detach();
      let recording;
      try { recording = capture.finish(); }
      catch {
        state = 'error';
        error = 'Chiusura della registrazione interrotta. Usa il recupero dal PC.';
        throw new Error(error);
      } finally {
        await link.leave().catch(() => warn('Verifica la disconnessione dal canale vocale.'));
        if (!recording) refresh();
      }
      return deliver(recording);
    }),
    async panel() {
      expected(link?.ready(), 'Collega prima il bot Discord.');
      await link.refresh(true);
      return report();
    },
    async notify(text) {
      if (link?.ready() && config?.notify) await link.notify(text);
    },
    recoveries: () => pending(directory, config?.campaignId).filter(row => row.id !== active?.meta.id),
    recover: id => run(async () => {
      expected(!active, 'Termina la registrazione prima del recupero.');
      return deliver(repair(directory, id, config?.campaignId));
    })
  };
  return controls;
}
