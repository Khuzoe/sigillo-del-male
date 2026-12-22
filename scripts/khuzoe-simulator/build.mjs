import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { root, dir, lock, bundle, pinned } from './bundle.mjs';
import { checkManifest } from '../../assets/js/shared/khuzoe-blocks/index.mjs';
import { examples } from '../../assets/js/shared/khuzoe-blocks/simulator/examples.mjs';
import { localExamples } from '../../assets/js/shared/khuzoe-blocks/local-examples.mjs';

const manifest = JSON.parse(pinned('manifest.json'));
const directory = JSON.parse(pinned('directory.json'));
const checked = checkManifest(manifest);
for (const example of examples) checked.describe(example.id);
for (const example of localExamples) checkManifest(example.manifest).describe(example.entry);
const [app,worker] = await Promise.all([bundle('app.mjs'),bundle('worker.mjs',{trace:true})]);
const read = file => readFileSync(resolve(dir,file),'utf8').replace(/\r\n/g,'\n');
const safe = code => code.replace(/<\/script/gi,'<\\/script');
const payload = JSON.stringify({manifest,directory}).replaceAll('<','\\u003c');
// I ritratti dimostrativi sono risorse statiche della wiki, disponibili anche offline.
const portrait = name => readFileSync(resolve(process.env.KHUZOE_WIKI_TOOLS ?? root,'assets/img/players',name+'.webp')).toString('base64');
const styles = read('style.css') + '\n' + read('scene.css')
  .replace('__ACTOR__',portrait('valdor')).replace('__TARGET__',portrait('theldarion-avatar')) +
  '\n' + read('area-answer.css') + '\n' + read('map.css')
    .replace('__FLOOR__',Buffer.from(read('ruins.svg')).toString('base64'))
    .replace('__VELKARYA__',portrait('../creatures/bestiary/velkarya')).replace('__RANDRA__',portrait('randra'));
const pieces = {APP:safe(app),WORKER:safe(worker),DATA:payload,STYLE:styles,VERSION:lock.moduleVersion};
const html = read('page.html').replace(/\[\[([A-Z]+)\]\]/g,(_,name) => pieces[name]);
const out = resolve(root,'output/khuzoe-blocks');
const target = resolve(out,'simulatore.html');
if (process.argv.includes('--check')) {
  if (readFileSync(target,'utf8') !== html) throw Error('Rigenera simulatore.html');
} else {
  mkdirSync(out,{recursive:true});
  writeFileSync(target,html);
}
console.log('Simulatore locale · ' + (examples.length + localExamples.length) + ' esempi · ' + checked.programs + ' programmi SDK · ' +
  directory.rows.length + ' profili · ' + Math.round(Buffer.byteLength(html)/1024) + ' KiB');
