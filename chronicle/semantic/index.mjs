import { fork } from 'node:child_process';
import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { assets, modelDir } from './model.mjs';

const require = createRequire(import.meta.url);

export function available() {
  try {
    require.resolve('@huggingface/tokenizers');
    require.resolve('onnxruntime-node');
    const root = modelDir();
    return assets.every(([file, bytes]) => statSync(join(root, file)).size === bytes);
  } catch { return false; }
}

export async function semanticSearch({ directory, docs, query, limit = 8, signal }) {
  signal?.throwIfAborted();
  if (!docs?.length || !query?.trim() || !(limit > 0) || !available()) return [];
  const task = {
    root: modelDir(), directory: resolve(directory), query, limit: Math.trunc(limit),
    docs: docs.map(({name, text}) => [name || '', text || ''])
  };
  // Keep the native runtime and its CPU work separate from the Discord recorder.
  return new Promise((ok, fail) => {
    const env = Object.fromEntries(Object.entries(process.env)
      .filter(([k]) => /^(PATH|SYSTEMROOT|WINDIR|TMP|TEMP|TMPDIR|HOME|USERPROFILE|LOCALAPPDATA|APPDATA)$/i.test(k)));
    const child = fork(new URL('./engine.mjs', import.meta.url), [], {
      execArgv: [], env, windowsHide: true, silent: true, signal
    });
    let reply, error = '';
    child.stderr.on('data', chunk => { error = (error + chunk).slice(-600); });
    child.stdout.resume();
    child.on('error', e => fail(signal?.reason || e));
    child.once('message', data => { reply = data; });
    child.once('close', code => {
      if (code === 0 && reply?.indices) ok(reply.indices.map(i => docs[i]));
      else fail(Error(reply?.error || error || 'Ricerca semantica interrotta.'));
    });
    child.send(task);
  });
}
