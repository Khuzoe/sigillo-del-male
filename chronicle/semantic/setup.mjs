import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rename, rm } from 'node:fs/promises';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { modelDir, assets, revision } from './model.mjs';

const root = modelDir();
async function check(path,size,hash) {
  let length = 0;
  const sha = createHash('sha256');
  for await (const chunk of createReadStream(path)) {
    sha.update(chunk);
    length += chunk.length;
  }
  if (length !== size || sha.digest('hex') !== hash) throw Error('Verifica di integrità fallita per ' + path);
}
for (const [file,size,hash] of assets) {
  const dest = join(root,file);
  if (existsSync(dest)) { await check(dest,size,hash); continue; }
  await mkdir(dirname(dest),{recursive:true});
  const tmp = dest + '.' + randomUUID() + '.tmp';
  console.log('Scarico',file);
  try {
    const url = 'https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/resolve/' + revision + '/' + file;
    const res = await fetch(url,{signal:AbortSignal.timeout(600000)});
    if (!res.ok) throw Error('Scaricamento non riuscito (HTTP ' + res.status + ').');
    await pipeline(res.body,createWriteStream(tmp,{flags:'wx'}));
    await check(tmp,size,hash);
    await rename(tmp,dest);
  } finally { await rm(tmp,{force:true}); }
}
console.log('Modello semantico verificato e disponibile in',root);
