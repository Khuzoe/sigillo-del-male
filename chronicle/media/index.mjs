import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, extname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const pyHelper = join(here, 'speakers.py');
const windows = process.platform === 'win32';
const runtimeDirs = [
  process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'KhuzoeChronicle', 'Media'),
  windows && join(homedir(), 'AppData', 'Local', 'KhuzoeChronicle', 'Media'),
  join(here, 'runtime')
].filter(Boolean);
const audio = new Set(['.mp3','.ogg','.opus','.m4a','.mp4','.webm','.mkv','.avi','.aac','.mov',
  '.flac','.wav','.wma','.m4v','.mka','.mpeg','.mpg','.oga','.aiff','.aif','.mpga','.ts','.m2ts','.3gp']);
const written = new Set(['.txt','.md','.srt','.vtt','.pdf']);
const unassigned = 'Voce non identificata';
const isFile = p => { try { return !!p && statSync(p).isFile(); } catch { return false; } };
const fromRuntime = rel => runtimeDirs.map(p => join(p, rel)).find(isFile);

function program(custom, binary, bundled) {
  const file = binary + (windows ? '.exe' : '');
  if (custom) {
    if (!isAbsolute(custom) || (windows && extname(custom).toLowerCase() !== '.exe')) return;
    return isFile(custom) ? custom : undefined;
  }
  const shipped = bundled && fromRuntime(join(bundled, file));
  if (shipped) return shipped;
  return (process.env.PATH || '').split(delimiter)
    .filter(p => isAbsolute(p) && !/WindowsApps$/i.test(p))
    .map(p => join(p, file)).find(isFile);
}

function locate(settings) {
  return {
    whisper: program(settings.whisper, 'whisper-cli', 'whisper-b5907'),
    ffmpeg: program(settings.ffmpeg, 'ffmpeg', 'ffmpeg-9.1'),
    python: program(settings.python, windows ? 'python' : 'python3', windows ? join('pyannote-env', 'Scripts') : null),
    model: settings.model || fromRuntime('ggml-small-q5_1.bin') || fromRuntime('ggml-base-q5_1.bin'),
    vad: settings.vad === false ? null : settings.vadModel || (!settings.whisper && fromRuntime('ggml-silero-v6.2.0.bin')),
    diarizationModel: settings.diarizationModel ||
      runtimeDirs.map(p=>join(p,'community-1')).find(p=>isFile(join(p,'config.yaml'))) || ''
  };
}

// Keep credentials (including those of the Discord client) out of local tools.
function processEnv() {
  const env = {};
  for (const [k,v] of Object.entries(process.env)) {
    if (/^(PATH|SYSTEMROOT|WINDIR|TMP|TEMP|TMPDIR|HOME|USERPROFILE|LOCALAPPDATA|APPDATA|PROGRAMFILES|CUDA_PATH|LANG|LC_ALL)$/i.test(k)) env[k] = v;
  }
  return { ...env, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1', HF_HUB_DISABLE_TELEMETRY: '1', PYANNOTE_METRICS_ENABLED: '0' };
}

function run(bin, args, { signal, onLog, collect = 0, cwd } = {}) {
  signal?.throwIfAborted();
  return new Promise((ok, fail) => {
    const child = spawn(bin, args, {
      windowsHide: true, cwd, env: processEnv(), shell: false,
      stdio: ['ignore', collect ? 'pipe' : 'ignore', 'pipe']
    });
    const cancel = () => child.kill();
    signal?.addEventListener('abort', cancel, { once: true });
    let tail = '', length = 0, failure;
    const chunks = [];
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => {
      tail = (tail + chunk).slice(-1800);
      if (onLog) onLog(chunk);
    });
    child.stdout?.on('data', buf => {
      length += buf.length;
      if (length <= collect) chunks.push(buf);
      else { failure = new Error('Risposta dello strumento multimediale troppo lunga.'); cancel(); }
    });
    child.on('error', error => { failure = error; });
    child.once('close', code => {
      signal?.removeEventListener('abort', cancel);
      if (signal?.aborted) fail(signal.reason);
      else if (failure) fail(failure);
      else if (code !== 0) fail(new Error((tail.trim() || 'Uscita imprevista dello strumento') + ' (' + code + ')'));
      else ok(Buffer.concat(chunks));
    });
  });
}

async function hasDiarization(tools) {
  if (!tools.python || !isAbsolute(tools.diarizationModel) || !isFile(join(tools.diarizationModel, 'config.yaml'))) return false;
  try {
    await run(tools.python, ['-I', pyHelper, '--check'], { signal: AbortSignal.timeout(6000) });
    return true;
  } catch { return false; }
}

export async function diagnose(settings = {}) {
  const tools = locate(settings);
  return {
    whisper: !!tools.whisper, ffmpeg: !!tools.ffmpeg,
    model: isFile(tools.model), vad: isFile(tools.vad), python: !!tools.python,
    diarization: await hasDiarization(tools)
  };
}

function clock(raw) {
  const parts = raw.replace(',', '.').split(':').map(Number);
  return parts.reverse().reduce((s,n,i) => s + n * 60 ** i, 0);
}

export function subtitles(text, speaker = unassigned) {
  const result = [];
  for (const block of text.trim().split(/\n[ \t]*\n+/)) {
    const lines = block.split('\n');
    const index = lines.findIndex(line => line.includes('-->'));
    if (index < 0) continue;
    const stamp = lines[index].match(/^\s*((?:\d+:)?\d{2}:\d{2}(?:[.,]\d+)?)\s*-->\s*((?:\d+:)?\d{2}:\d{2}(?:[.,]\d+)?)/);
    if (!stamp) continue;
    const start = clock(stamp[1]), end = clock(stamp[2]);
    const line = lines.slice(index + 1).join(' ').trim();
    const who = line.match(/^<v(?:\.[^\s>]*)?\s+([^>]+)>/i)?.[1]?.trim();
    const body = line.replace(/<[^>]+>/g, '').trim();
    if (body && end >= start && Number.isFinite(end)) result.push({start, end, speaker:who || speaker, text:body});
  }
  return result;
}

async function readDocument(path, ext, label, signal) {
  if ((await stat(path)).size > 64 * 1024 * 1024) throw new Error('Il documento supera i 64 MiB. Dividilo in parti per la lettura locale.');
  const data = await readFile(path, {signal});
  if (ext === '.pdf') {
    const { extractText, getDocumentProxy } = await import('unpdf');
    const doc = await getDocumentProxy(new Uint8Array(data), {
      isEvalSupported:false, useWasm:false, disableFontFace:true, verbosity:0,
      stopAtErrors:true, disableAutoFetch:true
    });
    try {
      const {text} = await extractText(doc, {mergePages:false});
      const pages = text.map((body, i) => ({
        start:0, end:0, speaker:'Pagina ' + (i + 1), text:body.replace(/\0/g, '').trim()
      })).filter(row => row.text);
      if (!pages.length) throw new Error('PDF senza testo leggibile. Esegui il riconoscimento del testo (OCR) prima di importarlo.');
      return pages;
    } finally { await doc.loadingTask.destroy(); }
  }
  const text = data.toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!text || text.includes('\0')) throw new Error('Il documento è vuoto o non è un testo UTF-8.');
  if (ext === '.srt' || ext === '.vtt') {
    const segments = subtitles(text, label || unassigned);
    if (!segments.length) throw new Error('Nessuna battuta con orario valida nei sottotitoli.');
    return segments;
  }
  return [{start:0, end:0, speaker:label || 'Testo', text}];
}

// Decode only local media. Do not follow playlists or open remote URLs.
function decodeArgs(path, stream = 0, start, duration) {
  if (!audio.has(extname(path).toLowerCase()) || !Number.isSafeInteger(stream) || stream < 0) {
    throw new Error('Sorgente audio non valida.');
  }
  return ['-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file',
    '-format_whitelist','wav,mp3,ogg,flac,matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,aac,asf,aiff,avi,mpeg,mpegts',
    ...(start == null ? [] : ['-ss', String(start)]), '-i', resolve(path),
    ...(duration == null ? [] : ['-t', String(duration)]), '-map', '0:a:' + stream,
    '-map_metadata','-1','-vn','-sn','-dn','-ac','1','-ar','16000','-c:a','pcm_s16le'];
}

export async function previewClip({path, start=0, end, settings={}, signal, stream=0}) {
  const {ffmpeg} = locate(settings);
  if (!ffmpeg) throw new Error('FFmpeg non trovato.');
  if (!Number.isFinite(start) || start < 0 || (end != null && (!Number.isFinite(end) || end <= start))) {
    throw new Error('Intervallo audio non valido.');
  }
  const duration = Math.min(20, (end ?? start + 8) - start);
  const args = [...decodeArgs(path, stream, start, duration), '-f','wav','pipe:1'];
  const buf = await run(ffmpeg, args, {signal, collect:1024 * 1024});
  const data = buf.indexOf('data');
  if (data < 0 || data + 8 >= buf.length) throw new Error('L’estratto non contiene audio.');
  buf.writeUInt32LE(buf.length - 8, 4);
  buf.writeUInt32LE(buf.length - data - 8, data + 4);
  return buf;
}

// A speaker label is a hypothesis. Leave a line unassigned if two voices
// overlap substantially or if there is little support for one of them.
export function assignSpeakers(segments, spans) {
  const sorted = spans.filter(s => Number.isFinite(s.start) && s.end > s.start && s.speaker)
    .sort((a,b) => a.start-b.start);
  let first = 0;
  return segments.map(row => {
    const weights = new Map();
    while (first < sorted.length && sorted[first].end <= row.start) first++;
    for (let i=first; i<sorted.length && sorted[i].start < row.end; i++) {
      const span = sorted[i];
      const overlap = Math.min(row.end, span.end) - Math.max(row.start, span.start);
      if (overlap > 0) weights.set(span.speaker, (weights.get(span.speaker)||0) + overlap);
    }
    const [best, next] = [...weights].sort((a,b) => b[1] - a[1]);
    const certain = best && best[1] >= (row.end-row.start)*0.45 && (!next || next[1] < best[1]*0.25);
    return {...row,speaker:certain ? best[0] : unassigned};
  });
}

async function audioTrack({track, tools, dir, label, prompt, signal, report, warnings, diarize}) {
  const wav = join(dir,'mono.wav');
  const prefix = join(dir,'voce');
  report('Estrazione audio a 16 kHz');
  await run(tools.ffmpeg,[...decodeArgs(track.path,track.stream),wav],{signal,cwd:dir});
  const args = ['-m',tools.model,'-l','it','-f',wav,'-of',prefix,'-oj','-pp'];
  if (prompt) args.push('--prompt',prompt);
  if (isFile(tools.vad)) args.push('--vad','-vm',tools.vad,'--vad-min-silence-duration-ms','500');
  report('Trascrizione italiana in corso');
  let last = -1;
  await run(tools.whisper,args,{signal,cwd:dir,onLog:line => {
    const pct = line.match(/progress\s*=\s*(\d+)%/i)?.[1];
    if (pct && +pct > last) { last = +pct; report('Trascrizione ' + pct + '%'); }
  }});
  const result = JSON.parse(await readFile(prefix + '.json', 'utf8'));
  if (!Array.isArray(result.transcription)) throw new Error('Risposta Whisper non riconosciuta.');
  let rows = result.transcription.map(t => ({
    start:t.offsets.from / 1000, end:t.offsets.to / 1000, speaker:label || unassigned, text:t.text.trim()
  })).filter(row => row.text && row.start >= 0 && row.end >= row.start && Number.isFinite(row.end));
  if (rows.length && diarize) {
    if (await hasDiarization(tools)) {
      try {
        report('Distinzione delle voci con pyannote');
        const out = join(dir,'parlanti.json');
        await run(tools.python,['-I',pyHelper,tools.diarizationModel,wav,out],{signal,cwd:dir});
        rows = assignSpeakers(rows, JSON.parse(await readFile(out,'utf8')));
        warnings.push('Verifica i parlanti stimati prima della sintesi. Le voci sovrapposte possono essere ambigue.');
      } catch (error) {
        signal?.throwIfAborted();
        warnings.push('Riconoscimento delle voci non riuscito. Assegna i parlanti manualmente. ' + error.message.slice(-300));
      }
    } else warnings.push('Pyannote o il modello locale non disponibile. Assegna i parlanti manualmente.');
  }
  return rows;
}

export async function transcribe({tracks, directory, settings={}, glossary=[], onProgress=()=>{}, signal}) {
  signal?.throwIfAborted();
  if (!Array.isArray(tracks) || !tracks.length) throw new Error('Seleziona almeno una sorgente.');
  const tools = locate(settings), segments = [], warnings = [];
  const prompt = [...new Set(glossary.filter(s => typeof s === 'string').map(s => s.replace(/[\u0000-\u001f]/g,' ').trim()).filter(Boolean))]
    .join(', ').slice(0,240);
  for (const [i,track] of tracks.entries()) {
    signal?.throwIfAborted();
    if (!track?.path || !isFile(track.path)) throw new Error('File della traccia ' + (i+1) + ' non disponibile.');
    const ext = extname(track.path).toLowerCase();
    const label = String(track.character || track.name || (tracks.length>1 ? 'Pista '+(i+1) : '')).trim();
    const report = msg => onProgress('Traccia ' + (i+1) + '/' + tracks.length + ' · ' + msg);
    let rows;
    if (written.has(ext)) {
      report('Lettura del documento');
      rows = await readDocument(track.path,ext,label,signal);
    } else {
      if (!audio.has(ext)) throw new Error('Formato non supportato. Usa un file audio, video, PDF, TXT, MD, SRT o VTT.');
      if (!tools.ffmpeg || !tools.whisper || !isFile(tools.model)) {
        throw new Error('Servono FFmpeg, whisper-cli e un modello GGML. Esegui media/setup.ps1 oppure configura i percorsi nelle impostazioni.');
      }
      await mkdir(directory,{recursive:true});
      const dir = await mkdtemp(join(resolve(directory),'media-'));
      try {
        rows = await audioTrack({track,tools,dir,label,prompt,signal,report,warnings,
          diarize:settings.diarization === true && tracks.length === 1 && !track.discordId});
      } finally { await rm(dir,{recursive:true,force:true,maxRetries:3}); }
      if (!rows.length) warnings.push('Nessuna voce rilevata nella traccia ' + (i+1) + '.');
    }
    for (const row of rows) {
      // The speaker can be renamed in review. Keep a stable link to the audio.
      if (tracks.length > 1) row.trackIndex = i;
      if (settings.speakerMap && Object.hasOwn(settings.speakerMap, row.speaker)) {
        row.speaker = String(settings.speakerMap[row.speaker] || row.speaker);
      }
      if (Number.isFinite(track.offset) && track.offset > 0) {
        row.start += track.offset;
        row.end += track.offset;
      }
      segments.push(row);
    }
  }
  signal?.throwIfAborted();
  if (!segments.length) throw new Error('Nessun parlato trascrivibile. Controlla l’audio o importa una trascrizione esistente.');
  segments.sort((a,b) => a.start-b.start);
  onProgress('Importazione completata · ' + segments.length + ' segmenti');
  return {segments,warnings};
}
