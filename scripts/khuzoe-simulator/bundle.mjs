import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

export const root = resolve(dirname(fileURLToPath(import.meta.url)),'../..');
export const dir = resolve(root,'assets/js/shared/khuzoe-blocks/simulator');
const tools = resolve(process.env.KHUZOE_WIKI_TOOLS ?? root,'workers/main-worker/package.json');
const { build } = createRequire(tools)('esbuild');
export const lock = JSON.parse(readFileSync(resolve(root,'scripts/khuzoe-catalog/sdk.lock.json')));
export const sdk = resolve(root,'output/khuzoe-blocks',lock.moduleVersion);
export function pinned(file, folder = sdk) {
  const text = readFileSync(resolve(folder,file),'utf8').replace(/\r\n/g,'\n');
  if (createHash('sha256').update(text).digest('hex') !== lock.sha256[file])
    throw new Error('SDK da verificare · ' + file);
  return text;
}

// Solo nel worker di prova. Il nucleo originale resta identico su disco.
// Inoltra un riepilogo dei valori già calcolati senza rivalutare guardie,
// formule o rimborsi. Qualunque cambio del runtime richiede una revisione.
function observe(text) {
  const before = 'if(step.when && !step.when(env))continue;\n        const args=step.run(env);';
  const after = [
    'const note = {program:rule.id,step:i,op,as,commit:step.commit,rollback:step.rollback};',
    'if(step.when && !step.when(env)){options?.observe?.({...note,skip:true});continue;}',
    'const args=step.run(env);',
    'options?.observe?.(op==="guard"?{...note,passed:!!args}:',
    '  op==="set"||op==="return"?{...note,value:args.value}:',
    '  op==="program.run"?{...note,child:args.program}:note);'
  ].join('\n');
  const undo = 'undo=()=>handlers.get(step.rollback)(payload);';
  const mark = 'undo=()=>{options?.observe?.({...note,op:step.rollback,as:undefined,rollback:undefined,refund:true});return handlers.get(step.rollback)(payload);};';
  if (!text.includes(before) || !text.includes(undo)) throw new Error('Runtime privo dei punti di osservazione attesi.');
  return text.replace(before,after).replace(undo,mark);
}
export async function bundle(file, {trace = false, format = 'iife'} = {}) {
  const result = await build({
    entryPoints:[resolve(dir,file)], bundle:true, write:false, platform:'browser',format,
    target:['es2022'], minify:true, charset:'utf8', legalComments:'none',
    plugins:[{name:'khuzoe-local',setup(builder) {
      builder.onLoad({filter:/[\\/]runtime[\\/](core|compose)\.mjs$/},args => {
        const file = args.path.endsWith('core.mjs') ? 'core.mjs' : 'compose.mjs';
        const text = pinned(file,dirname(args.path));
        return {contents:trace && file === 'core.mjs' ? observe(text) : text,loader:'js'};
      });
    }}]
  });
  return result.outputFiles[0].text;
}
