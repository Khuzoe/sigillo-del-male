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
// La versione Web condivide l'archivio statico dell'editor. Il file autonomo
// mantiene i dati incorporati e il divieto di qualsiasi connessione.
const web = process.argv.includes('--web');
async function openWebSimulator(start) {
  const status = document.createElement('p');
  status.setAttribute('role','status');
  status.textContent = 'Caricamento delle automazioni…';
  document.querySelector('main').prepend(status);
  try {
    const response = await fetch('./archivio.json',{mode:'same-origin',credentials:'omit'});
    if (!response.ok) throw Error('Archivio non disponibile');
    document.getElementById('payload').textContent = await response.text();
    start();
    status.remove();
  } catch {
    status.textContent = 'Impossibile aprire il simulatore. Ricarica la pagina per riprovare.';
    if (window.parent !== window)
      window.parent.postMessage({type:'khuzoe:sim-error',message:status.textContent},location.origin);
  }
}
const init = web ? '(' + openWebSimulator.toString() + ')(() => {\n' + app + '\n});' : app;
const pieces = {APP:safe(init),WORKER:safe(worker),DATA:web?'':payload,STYLE:styles,VERSION:lock.moduleVersion};
const page = read('page.html');
const template = web ? page.replace("connect-src 'none'", "connect-src 'self'") : page;
const html = template.replace(/\[\[([A-Z]+)\]\]/g,(_,name) => pieces[name]);
const out = web ? resolve(root,'assets/khuzoe-blocks',lock.moduleVersion) : resolve(root,'output/khuzoe-blocks');
const files = {'simulatore.html':html};
if (web) files['archivio.json'] = payload;
for (const [file,content] of Object.entries(files)) {
  const target = resolve(out,file);
  if (process.argv.includes('--check')) {
    if (readFileSync(target,'utf8').replace(/\r\n/g,'\n') !== content) throw Error('Rigenera ' + file);
  } else {
    mkdirSync(out,{recursive:true});
    writeFileSync(target,content);
  }
}
console.log('Simulatore ' + (web?'web':'locale') + ' · ' + (examples.length + localExamples.length) + ' esempi · ' + checked.programs + ' programmi SDK · ' +
  directory.rows.length + ' profili · ' + Math.round(Buffer.byteLength(html)/1024) + ' KiB');
