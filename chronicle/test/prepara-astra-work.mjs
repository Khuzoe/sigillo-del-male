// Isolated trial. No network, no transcription and no changes to Chronicle settings.
// node chronicle/test/prepara-astra-work.mjs input.m4a --check
// node chronicle/test/prepara-astra-work.mjs input.m4a new-folder
import {execFileSync} from 'node:child_process';
import {constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmdirSync, statSync, unlinkSync} from 'node:fs';
import {extname, join, resolve} from 'node:path';
import {homedir, tmpdir} from 'node:os';

const [input, dest] = process.argv.slice(2);
const check = dest === '--check';
if (!input || !dest || !['.m4a','.mp4'].includes(extname(input).toLowerCase()) ||
    !statSync(input).isFile()) throw Error('Specifica un M4A o MP4 con una traccia AAC e una cartella nuova, oppure --check.');
const ffmpeg = process.platform === 'win32'
  ? [process.env.LOCALAPPDATA, join(homedir(),'AppData','Local')].filter(Boolean)
    .map(root => join(root,'KhuzoeChronicle','Media','ffmpeg-9.1','ffmpeg.exe')).find(existsSync)
  : 'ffmpeg';
if (!ffmpeg) throw Error('FFmpeg di Chronicle non trovato.');
const env = Object.fromEntries(Object.entries(process.env)
  .filter(([k]) => /^(PATH|SYSTEMROOT|WINDIR|TMP|TEMP|TMPDIR|LOCALAPPDATA)$/i.test(k)));
function run(file, args) {
  return execFileSync(ffmpeg, ['-nostdin','-hide_banner','-v','error','-xerror','-n',
    '-protocol_whitelist','file','-f','mov','-i',resolve(file),...args],
  {encoding:'utf8', env, timeout:600000, windowsHide:true});
}
function audio(file) {
  // Compare both the encoded packets and the decoded samples, including the last one.
  const hashes = run(file, ['-map','0:a:0','-map','0:a:0','-c:a:0','copy',
    '-c:a:1','pcm_s16le','-f','streamhash','-hash','sha256','pipe:1']);
  if (!/^#codec_id 0: aac\s*$/m.test(hashes)) throw Error('Questo test richiede una traccia AAC.');
  const streams = [...hashes.matchAll(/^([01]),\s*(\d+),\s*([a-f0-9]{64})\s*$/gm)];
  if (streams.length !== 2 || streams.some(row => !Number(row[2]))) throw Error('Verifica audio incompleta.');
  return hashes;
}

const original = audio(input);
const dir = check ? mkdtempSync(join(tmpdir(),'khuzoe-mp4-')) : resolve(dest);
if (!check) mkdirSync(dir);
const output = join(dir,'sessione.mp4');
let ok = false;
try {
  run(input, ['-f','lavfi','-i','color=c=black:s=320x180:r=1','-map','1:v:0','-map','0:a:0',
    '-map_metadata','-1','-map_chapters','-1','-c:v','libx264','-preset','veryfast','-crf','35',
    '-pix_fmt','yuv420p','-bf','0','-c:a','copy','-shortest','-movflags','+faststart',output]);
  if (audio(output) !== original) throw Error('Controllo di integrità fallito. File di prova scartato.');
  const size = statSync(output).size;
  if (!check) copyFileSync(new URL('./astra-work.txt', import.meta.url),join(dir,'richiesta.txt'),constants.COPYFILE_EXCL);
  ok = true;
  console.log({tracciaAACIdentica:true,campioniPCMIdentici:true,byte:size,conservato:!check});
} finally {
  if (check || !ok) {
    try { unlinkSync(output); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    rmdirSync(dir);
  }
}
