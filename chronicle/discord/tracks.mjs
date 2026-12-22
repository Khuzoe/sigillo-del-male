import { closeSync, existsSync, fstatSync, fsyncSync, ftruncateSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, writeFileSync, writeSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

// Mono PCM16 data is written as it arrives. Gaps follow the same monotonic clock
// for all speakers. The mixer never buffers a whole session in RAM.
export const rate = 16000;
const headerSize = 44;
const maxSamples = Math.floor((0xffffffff - 36) / 2);
const recordingId = /^rec-[0-9a-f-]{36}$/;
const snowflake = /^\d{16,20}$/;

function header(samples) {
  const b = Buffer.alloc(headerSize);
  b.write('RIFF');
  b.writeUInt32LE(36 + samples * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(samples * 2, 40);
  return b;
}

function write(fd, bytes, offset) {
  for (let i = 0; i < bytes.length;) {
    const n = writeSync(fd, bytes, i, bytes.length - i, offset + i);
    if (!n) throw new Error('Disco non disponibile per la registrazione.');
    i += n;
  }
}

class Wave {
  constructor(path, existing = false) {
    this.path = path;
    if (existing && (!lstatSync(path).isFile() || lstatSync(path).nlink !== 1)) throw new Error('Traccia non valida.');
    this.fd = openSync(path, existing ? 'r+' : 'wx+', 0o600);
    try {
      if (!existing) write(this.fd, header(0), 0);
      this.samples = Math.floor((fstatSync(this.fd).size - headerSize) / 2);
      if (this.samples < 0 || this.samples > maxSamples) throw new Error('Dimensione WAV non valida.');
      if (existing) {
        const h = Buffer.alloc(headerSize);
        readSync(this.fd, h, 0, h.length, 0);
        if (!h.subarray(8, 40).equals(header(0).subarray(8, 40))) throw new Error('Formato WAV non valido.');
      }
    } catch (error) {
      this.close();
      throw error;
    }
  }
  append(bytes, position = this.samples) {
    const end = position + bytes.length / 2;
    if (!Number.isInteger(end) || end > maxSamples) throw new Error('Durata massima WAV superata.');
    write(this.fd, bytes, headerSize + position * 2);
    this.samples = end;
  }
  pad(end) {
    if (end > maxSamples) throw new Error('Durata massima WAV superata.');
    if (end > this.samples) {
      ftruncateSync(this.fd, headerSize + end * 2);
      this.samples = end;
    }
  }
  checkpoint(durable) {
    write(this.fd, header(this.samples), 0);
    if (durable) fsyncSync(this.fd);
  }
  close() {
    if (this.fd !== undefined) closeSync(this.fd);
    this.fd = undefined;
  }
}

function mix(tracks, output, until) {
  // Only mix finalized time ranges, keeping a short margin for network jitter.
  for (const track of tracks) track.pad(until);
  while (output.samples < until) {
    const length = Math.min(rate, until - output.samples);
    const sum = new Int32Array(length);
    const pcm = Buffer.allocUnsafe(length * 2);
    for (const track of tracks) {
      const read = readSync(track.fd, pcm, 0, pcm.length, headerSize + output.samples * 2);
      if (read !== pcm.length) throw new Error('Lettura della traccia incompleta.');
      for (let i = 0; i < length; i++) sum[i] += pcm.readInt16LE(2 * i);
    }
    for (let i = 0; i < length; i++) pcm.writeInt16LE(Math.max(-32768, Math.min(32767, sum[i])), 2 * i);
    output.append(pcm);
  }
}

function save(dir, metadata) {
  const tmp = join(dir, '.recording-' + randomUUID());
  writeFileSync(tmp, JSON.stringify(metadata, null, 2), { flag: 'wx', mode: 0o600, flush: true });
  renameSync(tmp, join(dir, 'recording.json'));
}

function fileName(id) {
  if (!snowflake.test(id)) throw new Error('Identificativo traccia non valido.');
  return 'user-' + id + '.wav';
}

function readRecording(directory, id) {
  if (!recordingId.test(id)) throw new Error('Identificativo registrazione non valido.');
  const dir = join(directory, id);
  const manifest = join(dir, 'recording.json');
  if (!lstatSync(dir).isDirectory() || !lstatSync(manifest).isFile()) throw new Error('Registrazione non valida.');
  const data = JSON.parse(readFileSync(manifest, 'utf8'));
  if (data.id !== id || data.format !== 1 || !Array.isArray(data.tracks)) throw new Error('Registro non valido.');
  return { dir, data };
}

function result(dir, data) {
  return {
    id: data.id, campaignId: data.campaignId, playedOn: data.playedOn, startedAt: data.startedAt,
    duration: data.duration, notes: data.notes, warnings: data.warnings, mixPath: join(dir, 'mix.wav'),
    tracks: data.tracks.map(({ name, character, discordId }) => ({
      name, character, discordId, path: join(dir, fileName(discordId))
    }))
  };
}

export class Capture {
  #waves = new Map();
  #clock;
  #started;
  #elapsed = 0;
  #flushed = 0;
  #peak = 0;
  constructor(directory, campaignId, { clock = () => performance.now(), date = new Date() } = {}) {
    this.#clock = clock;
    const id = 'rec-' + randomUUID();
    this.dir = join(directory, id);
    const playedOn = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    this.meta = {
      format: 1, id, campaignId, playedOn, startedAt: date.toISOString(), state: 'active',
      duration: 0, tracks: [], notes: [], warnings: []
    };
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    save(this.dir, this.meta);
    this.mix = new Wave(join(this.dir, 'mix.wav'));
    this.#started = clock();
  }
  get paused() { return this.#started === null; }
  get seconds() {
    return (this.#elapsed + (this.paused ? 0 : this.#clock() - this.#started)) / 1000;
  }
  pause() {
    if (this.paused) return;
    this.#elapsed += this.#clock() - this.#started;
    this.#started = null;
    this.checkpoint(true);
  }
  resume() {
    if (this.paused) this.#started = this.#clock();
  }
  note(text) {
    const value = String(text || '').trim().slice(0, 1000);
    if (!value) throw new Error('Inserisci il testo della nota.');
    this.meta.notes.push({ start: this.seconds, text: value });
    save(this.dir, this.meta);
  }
  warn(text) {
    if (this.meta.warnings.length < 50 && !this.meta.warnings.includes(text)) this.meta.warnings.push(text);
  }
  append({ discordId, name, character }, pcm) {
    if (this.paused || !pcm.length) return;
    let wave = this.#waves.get(discordId);
    if (!wave) {
      wave = new Wave(join(this.dir, fileName(discordId)));
      this.#waves.set(discordId, wave);
      this.meta.tracks.push({ discordId, name, character });
      save(this.dir, this.meta);
    }
    const arrival = Math.round(this.seconds * rate);
    const intended = Math.max(0, arrival - pcm.length / 2);
    // Keep consecutive packets contiguous despite jitter. A user joining
    // after a pause or halfway through starts on the shared recording clock.
    const gap = intended - wave.samples;
    const position = gap > rate * 0.06 || wave.samples === 0 ? Math.max(this.mix.samples, intended) : wave.samples;
    if (position > arrival + rate / 4) {
      this.warn('Alcuni pacchetti vocali sono arrivati in ritardo. Verifica la sincronizzazione.');
      return;
    }
    wave.append(pcm, position);
    this.#peak = Math.max(this.#peak, wave.samples);
  }
  checkpoint(force = false) {
    const samples = Math.round(this.seconds * rate);
    const limit = force ? Math.max(samples, this.#peak) : Math.max(0, samples - rate / 2);
    const durable = force || limit - this.#flushed >= rate * 15;
    const tracks = [...this.#waves.values()];
    if (tracks.length) mix(tracks, this.mix, limit);
    for (const track of [...tracks, this.mix]) track.checkpoint(durable);
    this.meta.duration = Math.max(samples, this.#peak) / rate;
    if (durable) {
      this.#flushed = limit;
      save(this.dir, this.meta);
    }
  }
  close() {
    for (const w of [...this.#waves.values(), this.mix]) w.close();
  }
  finish() {
    try {
      this.pause();
      this.meta.state = this.meta.tracks.length ? 'pending' : 'empty';
      save(this.dir, this.meta);
      return result(this.dir, this.meta);
    } finally { this.close(); }
  }
}

export function markDelivered(directory, id) {
  const { dir, data } = readRecording(directory, id);
  save(dir, { ...data, state: 'delivered' });
}

export function pending(directory, campaignId) {
  if (!existsSync(directory)) return [];
  const list = [];
  for (const id of readdirSync(directory).filter(name => recordingId.test(name))) {
    try {
      const { data } = readRecording(directory, id);
      if (campaignId && campaignId !== data.campaignId) continue;
      if (!['active', 'pending'].includes(data.state) || !data.tracks.length) continue;
      const { playedOn, campaignId: campaign, startedAt, duration } = data;
      list.push({ id, playedOn, campaignId: campaign, startedAt, duration, speakers: data.tracks.length });
    } catch { /* Skip unrelated or unreadable folders. */ }
  }
  return list.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export function repair(directory, id, campaignId) {
  const { dir, data } = readRecording(directory, id);
  if ((campaignId && data.campaignId !== campaignId) || !['active', 'pending'].includes(data.state)) {
    throw new Error('Questa registrazione non è in attesa di recupero per la campagna.');
  }
  const tracks = [];
  let output;
  try {
    for (const { discordId } of data.tracks) tracks.push(new Wave(join(dir, fileName(discordId)), true));
    const end = Math.max(0, ...tracks.map(w => w.samples));
    if (!end) throw new Error('Nessuna voce da recuperare.');
    const temp = join(dir, '.mix-' + randomUUID() + '.wav');
    output = new Wave(temp);
    mix(tracks, output, end);
    for (const track of [...tracks, output]) track.checkpoint(true);
    output.close();
    renameSync(temp, join(dir, 'mix.wav'));
    data.state = 'pending';
    data.duration = end / rate;
    save(dir, data);
    return result(dir, data);
  } finally {
    output?.close();
    for (const track of tracks) track.close();
  }
}
